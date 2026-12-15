// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { useRunQueue } from './RunWaitlist';
import { request } from './shared';

vi.mock('./shared', () => ({ request: vi.fn(), errorMessage: String }));
const api = vi.mocked(request);
afterEach(() => { cleanup(); api.mockReset(); });

test.each(['flash', 'event', 'training'] as const)('%s loads names only for the roster and refreshes after changes', async type => {
  const base = '/run/' + type + '/post/71/waitlist';
  const summary = { mine: true, totalWaiting: 2, waitingByGroup: { A: 2 }, waiting: [], groups: [] };
  api.mockResolvedValueOnce(summary).mockResolvedValueOnce({...summary, waiting:['one'], next:42})
    .mockResolvedValueOnce({...summary, waiting:['two']}).mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({...summary, mine:false, totalWaiting:1});
  const {result, rerender} = renderHook(tab => useRunQueue(type, 71, tab), {initialProps: '소개'});
  window.dispatchEvent(new Event('focus'));
  await waitFor(() => expect(result.current.queue?.mine).toBe(true));
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('get', base + '/page?names=false');
  expect(result.current.queue?.waitingByGroup?.A).toBe(2);
  rerender('명단');
  await waitFor(() => expect(result.current.queue?.next).toBe(42));
  expect(api).toHaveBeenLastCalledWith('get', base + '/page');
  await act(async () => { await result.current.more(); });
  expect(result.current.queue?.waiting).toEqual(['one','two']);
  rerender('소개');
  expect(api).toHaveBeenCalledTimes(3);
  await act(async () => { await result.current.leave(); });
  expect(api).toHaveBeenNthCalledWith(4, 'delete', base + '/me');
  expect(api).toHaveBeenLastCalledWith('get', base + '/page?names=false');
  expect(result.current.queue?.mine).toBe(false);
});

test('late summary cannot replace a roster', async () => {
  let finish!: (value: unknown) => void;
  api.mockReturnValueOnce(new Promise(resolve => {finish=resolve;}))
    .mockResolvedValueOnce({waiting:['one']});
  const {result, rerender} = renderHook(tab => useRunQueue('event', 1, tab), {initialProps:'소개'});
  rerender('명단');
  await waitFor(() => expect(result.current.queue?.waiting).toEqual(['one']));
  await act(async () => { finish({waiting:[]}); });
  expect(result.current.queue?.waiting).toEqual(['one']);
});
