import { expect, test } from 'vitest';
import { monthlyWindow } from './period';

test('한국 시간 기준으로 연말 월간 순위 기간을 전환한다', () => {
  expect(monthlyWindow(new Date('2026-12-31T14:59:59Z'))).toEqual({
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  expect(monthlyWindow(new Date('2026-12-31T15:00:00Z'))).toEqual({
    startDate: '2027-01-01',
    endDate: '2027-01-31',
  });
});

test('월말은 학기 마감일과 독립적으로 계산하고 윤년을 반영한다', () => {
  expect(monthlyWindow(new Date('2026-12-16T00:00:00+09:00')).endDate).toBe('2026-12-31');
  expect(monthlyWindow(new Date('2028-02-01T00:00:00+09:00')).endDate).toBe('2028-02-29');
});
