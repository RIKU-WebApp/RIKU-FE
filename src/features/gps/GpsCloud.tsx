import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { format } from 'date-fns';
import { ChevronLeft, ChevronRight, Cloud, CloudUpload, RefreshCw, Trash2 } from 'lucide-react';
import { kmSplits, paceSeconds } from './metrics';
import RouteMap from './RouteMap';
import { isCurrent, type GpsSession } from './session';
import { loadRun, type RunSummary, type SavedRun } from './storage';
import './gpsCloud.css';

type Props = { session: GpsSession; run?: SavedRun };
type Action = 'list' | 'detail' | 'upload' | 'route' | 'delete';
type Envelope = { isSuccess: boolean; result: unknown };

// Never replay a location request through the shared token-refresh interceptor.
const api = axios.create({ baseURL: import.meta.env.VITE_API_BASE_URL, timeout: 20_000 });
const path = '/user/gps-runs';
const maxPoints = 20_000;
const limit = '계정에는 한 번에 위치 2만 개, 4MB까지 저장할 수 있어요.';
const changed = '로그인 상태가 바뀌었어요. 계정을 확인한 뒤 다시 시도해 주세요.';
const invalid = '계정 기록을 확인하지 못했어요. 목록을 다시 불러와 주세요.';

function current(session: GpsSession) {
  try {
    return (
      isCurrent(session) &&
      session.owner === JSON.stringify([api.defaults.baseURL || location.origin, session.userId])
    );
  } catch {
    return false;
  }
}

function isSummary(value: unknown): value is RunSummary {
  const row = value as RunSummary;
  return (
    row?.finished === true &&
    typeof row.id === 'string' &&
    /^\d{1,10}(-\d{1,10}){3}$/.test(row.id) &&
    Number.isFinite(row.startedAt) &&
    row.startedAt > 0 &&
    row.startedAt <= 8.64e15 &&
    [row.distanceM, row.elapsedMs, row.activeMs].every((n) => Number.isFinite(n) && n >= 0) &&
    row.distanceM <= 500_000 &&
    Number.isSafeInteger(row.pointCount) &&
    row.pointCount >= 0 &&
    row.pointCount <= maxPoints
  );
}

function isDetail(row: RunSummary): row is SavedRun {
  const { points } = row as SavedRun;
  return (
    Array.isArray(points) &&
    points.length === row.pointCount &&
    points.every(
      (p) =>
        p &&
        Number.isFinite(p.lat) &&
        Math.abs(p.lat) <= 90 &&
        Number.isFinite(p.lng) &&
        Math.abs(p.lng) <= 180 &&
        Number.isInteger(p.segment) &&
        Number.isFinite(p.activeMs) &&
        Number.isFinite(p.distanceM) &&
        p.distanceM >= 0 &&
        p.distanceM <= row.distanceM
    )
  );
}

function message(error: unknown) {
  if (!axios.isAxiosError(error)) return invalid;
  switch (error.response?.status) {
    case 401:
    case 403:
      return changed;
    case 404:
      return '계정 기록을 찾을 수 없어요. 계정 기록 목록을 새로고침해 주세요.';
    case 409:
      return '계정에 다른 내용으로 저장된 기록이 있어요. 기존 기록을 덮어쓰지 않았어요.';
    case 413:
      return limit;
    case 400:
      return '러닝 기록 형식을 확인할 수 없어 저장하지 못했어요.';
    default:
      return '요청 결과를 확인하지 못했어요. 연결을 확인한 뒤 계정 기록을 다시 열어 주세요.';
  }
}

function clock(seconds: number | null) {
  if (seconds === null) return '--:--';
  const pad = (v: number) => String(v).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}

const distance = (row: RunSummary) => (row.distanceM / 1000).toFixed(2) + ' km';
const date = (row: RunSummary) => format(row.startedAt, 'yyyy.MM.dd HH:mm');

export default function GpsCloud({ session, run }: Props) {
  if (!current(session))
    return (
      <p className="gps-note" role="status">
        {changed}
      </p>
    );
  if (run && !run.finished) return null;
  // Do not carry a selected route or a successful upload across accounts or runs.
  return (
    <Panel
      key={JSON.stringify([session.owner, run?.id, run?.revision])}
      session={session}
      run={run}
    />
  );
}

function Panel({ session, run }: Props) {
  const [rows, setRows] = useState<RunSummary[]>();
  const [selected, setSelected] = useState<SavedRun>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stored, setStored] = useState(false);
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  async function perform(action: Action, row?: RunSummary) {
    if (request.current) return;
    if (!current(session)) return setError(changed);
    if (action === 'upload' && run) {
      const contents = run.pointCount
        ? 'GPS 좌표와 위치별 시간, 거리, 페이스'
        : '경로를 뺀 시간, 거리, 페이스';
      if (
        !window.confirm(
          '이 러닝의 ' +
            contents +
            '를 라이쿠 계정에 저장할까요? 기기에서 삭제해도 계정에는 남아요.'
        )
      )
        return;
    }
    if (
      action === 'route' &&
      !window.confirm(
        '계정에서 이 러닝의 경로와 구간별 페이스를 삭제할까요? 기기 기록은 그대로 남아요.'
      )
    )
      return;
    if (
      action === 'delete' &&
      !window.confirm(
        '계정에서 이 러닝 기록을 삭제할까요? 복구할 수 없으며 기기 기록은 그대로 남아요.'
      )
    )
      return;

    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let body: string | undefined;
      if (action === 'upload') {
        if (!run || !run.finished) return;
        if (run.pointCount > maxPoints) return setError(limit);
        // Another tab might have removed the route since this view was opened.
        const copy = await loadRun(session.owner, run.id).catch(() => undefined);
        if (signal.aborted) return;
        if (
          !copy?.finished ||
          copy.id !== run.id ||
          copy.revision !== run.revision ||
          copy.pointCount !== run.pointCount
        ) {
          return setError('기기 기록이 변경됐거나 읽을 수 없어요. 내 기록에서 다시 열어 주세요.');
        }
        body = JSON.stringify(copy);
        if (new TextEncoder().encode(body).byteLength > 4 * 1024 * 1024) return setError(limit);
      }

      if (!current(session)) return setError(changed);
      const url = row ? path + '/' + encodeURIComponent(row.id) : path;
      const { data } = await api.request<Envelope>({
        method:
          action === 'upload'
            ? 'PUT'
            : action === 'route' || action === 'delete'
              ? 'DELETE'
              : 'GET',
        url: action === 'route' ? url + '/route' : url,
        headers: {
          Authorization: session.token,
          ...(body && { 'Content-Type': 'application/json' }),
        },
        data: body,
        signal,
      });
      if (signal.aborted) return;
      if (!current(session)) return setError(changed);
      if (data?.isSuccess !== true) return setError(invalid);
      const result = data.result;
      if (action === 'list') {
        if (!Array.isArray(result) || !result.every(isSummary)) return setError(invalid);
        setRows(result);
      } else if (action === 'delete') {
        if ((result as { deleted?: boolean })?.deleted !== true) return setError(invalid);
        setRows(rows?.filter((item) => item.id !== row?.id));
        setSelected(undefined);
        setNotice('계정 기록을 삭제했어요.');
      } else {
        if (!isSummary(result) || result.id !== row?.id) return setError(invalid);
        if (action === 'upload') {
          setStored(true);
          setNotice('계정에 저장했어요.');
        } else if (action === 'route') {
          if (result.pointCount !== 0) return setError(invalid);
          setSelected({ ...result, points: [] });
          setRows(rows?.map((item) => (item.id === result.id ? result : item)));
          setNotice('계정의 경로와 구간별 페이스를 삭제했어요.');
        } else {
          if (!isDetail(result)) return setError(invalid);
          setSelected(result);
        }
      }
    } catch (cause) {
      if (signal.aborted) return;
      setError(current(session) ? message(cause) : changed);
      if (axios.isAxiosError(cause) && cause.response?.status === 404 && row && !run) {
        setRows(rows?.filter((item) => item.id !== row.id));
        setSelected(undefined);
      }
    } finally {
      request.current = undefined;
      if (!signal.aborted) setBusy(false);
    }
  }

  function close() {
    if (!selected) setRows(undefined);
    setSelected(undefined);
    setError('');
    setNotice('');
  }

  return (
    <section className="gps-cloud" aria-label="계정 기록">
      {run ? (
        <>
          <h2>
            <Cloud size={19} aria-hidden />
            계정에 사본 보관
          </h2>
          <p className="gps-cloud-note">
            {run.pointCount
              ? '이 러닝의 위치와 시간, 거리, 페이스를'
              : '경로 없이 시간, 거리, 페이스를'}{' '}
            라이쿠 서버에 저장해요. 다른 기기에서도 로그인 후 볼 수 있어요. 기기와 계정에서 각각
            삭제해야 해요.
          </p>
          {!stored && (
            <button
              type="button"
              className="gps-secondary"
              disabled={busy}
              onClick={() => perform('upload', run)}
            >
              <CloudUpload size={18} aria-hidden />
              계정에 저장
            </button>
          )}
        </>
      ) : (
        <div className="gps-cloud-heading">
          <button
            type="button"
            aria-expanded={!!rows}
            disabled={busy}
            onClick={() => (rows ? close() : perform('list'))}
          >
            {selected ? <ChevronLeft size={19} aria-hidden /> : <Cloud size={19} aria-hidden />}
            {selected ? '계정 기록 목록' : rows ? '계정 기록 접기' : '계정 기록 보기'}
          </button>
          {rows && !selected && (
            <button
              type="button"
              disabled={busy}
              aria-label="계정 기록 새로고침"
              onClick={() => perform('list')}
            >
              <RefreshCw size={17} aria-hidden />
            </button>
          )}
        </div>
      )}
      {busy && (
        <p className="gps-note" role="status">
          계정 기록을 확인하고 있어요.
        </p>
      )}
      {error && (
        <p className="gps-warning" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="gps-cloud-done" role="status">
          {notice}
        </p>
      )}
      {!selected && rows && (
        <div className="gps-list">
          <p className="gps-cloud-note">
            {rows.length
              ? '계정에 따로 저장한 러닝 ' + rows.length + '건이에요.'
              : '계정에 저장한 러닝이 없어요.'}
          </p>
          {rows.map((item) => (
            <button
              type="button"
              key={item.id}
              data-testid="gps-cloud-item"
              disabled={busy}
              onClick={() => perform('detail', item)}
            >
              <span>
                {date(item)}
                <strong>{distance(item)}</strong>
              </span>
              <span>
                {clock(Math.round(item.activeMs / 1000))}
                <br />
                {clock(paceSeconds(item.activeMs, item.distanceM))} /km
              </span>
              <ChevronRight size={16} aria-hidden />
            </button>
          ))}
        </div>
      )}
      {selected && (
        <>
          <Detail run={selected} />
          <div className="gps-erase">
            {selected.pointCount > 0 && (
              <button type="button" disabled={busy} onClick={() => perform('route', selected)}>
                계정 경로만 삭제
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => perform('delete', selected)}>
              <Trash2 size={15} aria-hidden />
              계정 기록 삭제
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Detail({ run }: { run: SavedRun }) {
  const splits = kmSplits(run.points);
  return (
    <>
      <div className="gps-dial">
        <div className="gps-status">
          <span>계정 기록</span>
          <span>{date(run)}</span>
        </div>
        <dl className="gps-stats">
          <div>
            <dt>거리</dt>
            <dd>{distance(run)}</dd>
          </div>
          <div>
            <dt>경과 시간</dt>
            <dd>{clock(Math.round(run.elapsedMs / 1000))}</dd>
          </div>
          <div>
            <dt>측정 시간</dt>
            <dd>{clock(Math.round(run.activeMs / 1000))}</dd>
          </div>
          <div>
            <dt>평균 페이스 /km</dt>
            <dd>{clock(paceSeconds(run.activeMs, run.distanceM))}</dd>
          </div>
        </dl>
      </div>
      {run.pointCount ? (
        <RouteMap key={run.id} points={run.points} count={run.pointCount} live={false} />
      ) : (
        <p className="gps-note">계정에 저장된 경로가 없어요.</p>
      )}
      {splits.length > 0 && (
        <section className="gps-splits">
          <h2>1 km 구간 페이스</h2>
          {splits.map((seconds, index) => (
            <div key={index}>
              <span>{index + 1} km</span>
              <strong>{clock(seconds)} /km</strong>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
