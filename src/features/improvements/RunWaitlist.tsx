import { availableSeats } from './availableSeats';
import { TotalCapacityInput } from './TotalCapacityInput';
import { PaceGroups, fromPlan, appendPlans, type GroupRow, type PacePlan } from './PaceGroups';
import { useEffect, useRef, useState } from 'react';
import { request, errorMessage } from './shared';

type Type = 'flash' | 'event' | 'training';
interface Queue { next?: number | null; totalWaiting: number; capacity: number | null; waiting: string[]; mine: boolean; groups: PacePlan[]; usedByGroup?: Record<string, number>; waitingByGroup?: Record<string, number> }
const path = (type: Type, id: string | number) => '/run/' + type + '/post/' + id + '/waitlist';

export function useRunQueue(type: Type, id: string | number | undefined, tab: string) {
  const [queue, setQueue] = useState<Queue>();
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const epoch = useRef(0);
  const loading = useRef(false);
  const [revision, setRevision] = useState(0);
  const lastFull = useRef(0);
  function refresh() {
    epoch.current++;
    lastFull.current = 0;
    setQueue(undefined);
    setRevision(value => value + 1);
  }
  useEffect(() => {
    setQueue(undefined);
    setError('');
    lastFull.current = 0;
  }, [type, id]);
  useEffect(() => {
    let active = true;
    let pending = false;
    const names = tab === '명단';
    async function load() {
      if (!id || pending) return;
      pending = true;
      const version = ++epoch.current;
      try {
        const result = await request<Queue>('get', path(type, id) + (names ? '/page' : '/page?names=false'));
        if (active && epoch.current === version) {
          lastFull.current = names ? Date.now() : 0;
          setQueue(result);
          setError('');
        }
      } catch (e) {
        if (active && epoch.current === version) { setError(errorMessage(e)); lastFull.current = 0; }
      } finally { pending = false; }
    }
    if (names || !lastFull.current || Date.now() - lastFull.current >= 1000) void load();
    window.addEventListener('focus', load);
    return () => { active = false; epoch.current++; window.removeEventListener('focus', load); };
  }, [type, id, tab, revision]);
  async function more() {
    const cursor = queue?.next;
    if (!id || cursor == null || loading.current) return;
    const version = epoch.current;
    loading.current = true;
    setLoadingMore(true);
    try {
      const page = await request<Queue>('get', path(type, id) + '/page?after=' + cursor);
      if (epoch.current === version) {
        setQueue(prev => prev?.next === cursor ? { ...page, waiting: [...prev.waiting, ...page.waiting] } : prev);
        setError('');
      }
    } catch (e) { if (epoch.current === version) setError(errorMessage(e)); }
    finally { loading.current = false; setLoadingMore(false); }
  }
  async function leave() {
    if (!id) return;
    try { await request('delete', path(type, id) + '/me'); refresh(); }
    catch (e) { setError(errorMessage(e)); }
  }
  const seats = queue?.usedByGroup ? availableSeats(queue.capacity, queue.groups, queue.usedByGroup) : undefined;
  return { queue, refresh, revision, leave, error, seats, more, loadingMore };
}

export function WaitingNames({ waitlist }: { waitlist: ReturnType<typeof useRunQueue> }) {
  const names = waitlist.queue?.waiting;
  if (!names?.length) return null;
  return <section className="mx-auto w-full max-w-[335px] py-4 text-left">
    <h3 className="mb-2 font-semibold">대기명단</h3>
    <ol>{names.map((name, i) => <li key={i} className="py-1">{name}</li>)}</ol>
    {waitlist.queue?.next != null && <button disabled={waitlist.loadingMore} onClick={waitlist.more}>대기 명단 더 보기</button>}
  </section>;
}

export function useCapacityInput(type: Type, id?: string) {
  const [value, setValue] = useState('');
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [groupsDirty, setGroupsDirty] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [loaded, setLoaded] = useState(!id);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoaded(false);
    setDirty(false);
    void request<Queue>('get', path(type, id) + '/page?names=false').then(data => {
      if (active) { setGroups((data.groups ?? []).map(fromPlan)); setValue(data.capacity?.toString() ?? ''); setLoaded(true); setError(''); }
    }).catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [type, id]);
  function append(data: FormData) {
    if (groupsDirty) appendPlans(data, groups);
    if (!dirty) return;
    if (value === '') { if (id) data.append('clearCapacity', 'true'); return; }
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 1000) throw new Error('정원은 1~1000명으로 입력해주세요.');
    data.append('capacity', String(number));
  }
  const fieldFor = (rows: GroupRow[]) => <div className="my-3">
    <TotalCapacityInput rows={rows} value={value} disabled={!loaded} onChange={v => { setDirty(true); setValue(v); }} />
    {error && <span role="alert">{error}</span>}
  </div>;
  const groupField = <fieldset disabled={!loaded}><PaceGroups rows={groups} onChange={rows => { setGroupsDirty(true); setGroups(rows); }} /></fieldset>;
  return { append, field: fieldFor(groups), fieldFor, groupField };
}
