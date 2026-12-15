// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { RankPatch, type RankMedal } from './RankMedals';
import { isIssued, useHonorRelease } from './honorRelease';

const done = {release: '2026-autumn-honors', endsBefore: '2026-12-16', settled: true, issuedCount: 3};

test('다른 종료일이나 발급 전 상태는 디자인을 공개하지 않는다', () => {
  expect(isIssued({...done, endsBefore:'2026-12-18'})).toBe(false);
  expect(isIssued({...done, issuedCount:0})).toBe(false);
  expect(isIssued({...done, settled:false})).toBe(false);
});

test('발급 지연 중 요청을 제한하고 다시 연결되면 확인한다', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-16T00:00:00+09:00'));
  const request = vi.fn().mockResolvedValue({ok:false});
  vi.stubGlobal('fetch',request);
  function Shelf(){ useHonorRelease(); return null; }
  try {
    render(<><Shelf/><Shelf/></>);
    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(request).toHaveBeenCalledTimes(15);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(request).toHaveBeenCalledTimes(16);
  } finally {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test('자정 이후 원장 확정 시 열린 목록과 그림을 함께 갱신하고 기존 크기를 유지한다', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T23:59:59.900+09:00'));
  const request = vi.fn()
    .mockResolvedValueOnce({ok:true, json:async () => ({...done,settled:false})})
    .mockResolvedValueOnce({ok:true, json:async () => done});
  vi.stubGlobal('fetch',request);
  const medal: RankMedal = {kind:'MONTH',start:'2026-10-01',place:1,achievedOn:'2026-10-31'};
  function Shelf(){
    const ready=useHonorRelease();
    return <section data-ready={ready}>
      <RankPatch medal={medal}/>
      <RankPatch medal={{...medal,kind:'SEMESTER',start:'2026-03-02'}}/>
    </section>;
  }
  try {
    const {container}=render(<Shelf/>);
    const sizes=()=>Array.from(container.querySelectorAll('svg'),svg=>{
      const [, , w,h]=svg.getAttribute('viewBox')!.split(' ').map(Number);
      return (h/w).toFixed(4);
    });
    const artwork=()=>Array.from(container.querySelectorAll('svg'), svg=>svg.getAttribute('viewBox'));
    const priorArt=artwork();
    const prior=sizes();
    expect(prior).toEqual(['1.0200','1.0200']);
    await act(async()=>{await vi.advanceTimersByTimeAsync(99);});
    expect(request).not.toHaveBeenCalled();
    await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
    expect(request).toHaveBeenCalledTimes(1);
    expect(container.querySelector('section')?.dataset.ready).toBe('false');
    expect(artwork()).toEqual(priorArt);
    await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
    expect(container.querySelector('section')?.dataset.ready).toBe('true');
    expect(artwork()).not.toEqual(priorArt);
    expect(sizes()).toEqual(prior);
    await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
