import type { TrackPoint } from './metrics';

export type RunSummary = {
  id: string;
  startedAt: number;
  elapsedMs: number;
  distanceM: number;
  activeMs: number;
  finished: boolean;
  revision: number;
  pointCount: number;
};

export type SavedRun = RunSummary & { points: TrackPoint[] };

type StoredRun = { owner: string; draftOwner?: string; summary: RunSummary };

const STORAGE_TIMEOUT_MS = 15_000;
const storageTimeout = () => new DOMException('기기 저장소가 응답하지 않습니다.', 'TimeoutError');

export class RunConflictError extends Error {
  constructor() {
    super('다른 탭에서 기록을 변경했습니다. 기록 목록을 다시 확인해 주세요.');
  }
}

export function createRun(startedAt = Date.now()): SavedRun {
  return {
    id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
    startedAt,
    elapsedMs: 0,
    distanceM: 0,
    activeMs: 0,
    finished: false,
    revision: 0,
    pointCount: 0,
    points: [],
  };
}

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('riku-gps', 1);
    // A queued open can hang behind a pending delete without firing "blocked".
    // IndexedDB cannot cancel an open, so release any late connection immediately.
    let abandoned = false;
    const fail = (error: DOMException | null) => {
      abandoned = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => fail(storageTimeout()), STORAGE_TIMEOUT_MS);
    opening.onblocked = () =>
      fail(new DOMException('다른 탭이 기기 저장소를 사용 중입니다.', 'InvalidStateError'));
    opening.onerror = () => fail(opening.error);
    opening.onupgradeneeded = () => {
      if (abandoned) return opening.transaction?.abort();
      const db = opening.result;
      const runs = db.createObjectStore('runs', { keyPath: ['owner', 'summary.id'] });
      runs.createIndex('owner', 'owner');
      // Finished runs omit draftOwner, so the unique index only covers open runs.
      runs.createIndex('draft', 'draftOwner', { unique: true });
      db.createObjectStore('chunks');
    };
    opening.onsuccess = () => {
      clearTimeout(timer);
      if (abandoned) return opening.result.close();
      resolve(opening.result);
    };
  });
}

async function transaction<T>(
  owner: string,
  mode: 'readonly' | 'readwrite',
  work: (runs: IDBObjectStore, chunks: IDBObjectStore) => Promise<T>
): Promise<T> {
  if (!owner.trim()) throw new Error('로그인 정보가 없습니다.');
  const db = await openDatabase();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const tx = db.transaction(['runs', 'chunks'], mode);
    const committed = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(storageTimeout()), STORAGE_TIMEOUT_MS);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('기록 저장이 취소되었습니다.'));
    });
    try {
      // A stalled request must not hide a timeout or a failed commit. A completed
      // request alone is not proof that the browser had space for the write.
      const [value] = await Promise.all([
        work(tx.objectStore('runs'), tx.objectStore('chunks')),
        committed,
      ]);
      return value;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // The transaction may already be committing or aborted.
      }
      if (error instanceof Error && error.name === 'ConstraintError') throw new RunConflictError();
      throw error;
    }
  } finally {
    clearTimeout(timer);
    db.close();
  }
}

function chunkRange(owner: string, id: string) {
  return IDBKeyRange.bound([owner, id, 0], [owner, id, Infinity]);
}

export function listRuns(owner: string): Promise<RunSummary[]> {
  return transaction(owner, 'readonly', async (runs) => {
    const rows: StoredRun[] = await request(runs.index('owner').getAll(owner));
    return rows.map((row) => row.summary).sort((a, b) => b.startedAt - a.startedAt);
  });
}

export function loadRun(owner: string, id: string): Promise<SavedRun | null> {
  return transaction(owner, 'readonly', async (runs, chunks) => {
    const row: StoredRun | undefined = await request(runs.get([owner, id]));
    if (!row) return null;
    const batches: TrackPoint[][] = await request(chunks.getAll(chunkRange(owner, id)));
    const points = batches.flat();
    if (points.length !== row.summary.pointCount) throw new Error('저장된 경로가 불완전합니다.');
    return { ...row.summary, points };
  });
}

// The caller keeps an append-only track and serializes checkpoints, carrying
// revision and pointCount forward only after a successful commit.
export async function saveRun(owner: string, run: SavedRun): Promise<RunSummary> {
  const { id, startedAt, elapsedMs, finished, revision, pointCount, points } = run;
  const last = points[points.length - 1];
  const summary: RunSummary = {
    id,
    startedAt,
    elapsedMs,
    finished,
    revision: revision + 1,
    pointCount: points.length,
    distanceM: last?.distanceM ?? 0,
    activeMs: last?.activeMs ?? 0,
  };
  // Snapshot the new suffix before yielding to the next location callback.
  const added = points.slice(pointCount);
  return transaction(owner, 'readwrite', async (runs, chunks) => {
    const row: StoredRun | undefined = await request(runs.get([owner, id]));
    if (
      row?.summary.finished ||
      (row?.summary.revision ?? 0) !== revision ||
      (row?.summary.pointCount ?? 0) !== pointCount ||
      summary.pointCount < pointCount
    ) {
      throw new RunConflictError();
    }
    if (added.length) chunks.add(added, [owner, id, pointCount]);
    runs.put({ owner, summary, draftOwner: finished ? undefined : owner });
    return summary;
  });
}

export async function removeRoute(owner: string, { id, revision }: RunSummary): Promise<void> {
  return transaction(owner, 'readwrite', async (runs, chunks) => {
    const row: StoredRun | undefined = await request(runs.get([owner, id]));
    if (!row?.summary.finished || row.summary.revision !== revision) throw new RunConflictError();
    chunks.delete(chunkRange(owner, id));
    runs.put({ owner, summary: { ...row.summary, pointCount: 0, revision: revision + 1 } });
  });
}

export function deleteRun(owner: string, { id, revision }: RunSummary): Promise<void> {
  return transaction(owner, 'readwrite', async (runs, chunks) => {
    const row: StoredRun | undefined = await request(runs.get([owner, id]));
    if (!row || row.summary.revision !== revision) throw new RunConflictError();
    chunks.delete(chunkRange(owner, id));
    runs.delete([owner, id]);
  });
}
