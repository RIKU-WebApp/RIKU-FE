// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import RankingPage from '../../pages/RankingPage';
import { MarathonPreviews } from '../improvements/MarathonPreviews';

const get = vi.hoisted(() => vi.fn());
vi.mock('@shared/lib/customAxios', () => ({ default: { get } }));
vi.mock('../improvements/MemberProfile', () => ({
  ProfileTrigger: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
afterEach(() => {
  cleanup();
  get.mockReset();
});

function response(month: boolean, scores = [23, 19, 19, 7], personal = 5, rank = 31) {
  return {
    data: {
      result: {
        startDate: month ? '2026-12-01' : '2026-08-31',
        endDate: month ? '2026-12-31' : '2026-12-15',
        top20: scores.map((totalPoints, i) => ({
          userId: i + 1,
          userName: '회원' + i,
          totalPoints,
        })),
        userPoints: rank < 0 ? null : { userId: 50, userName: '본인', totalPoints: personal },
        userRanking: rank,
      },
    },
  };
}
const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('월간 화면은 월간 API의 기간, 공동 순위와 20위 밖 내 점수를 함께 보여준다', async () => {
  get
    .mockResolvedValueOnce(response(false, [105, 91, 82], 67))
    .mockResolvedValueOnce(response(true));
  const { container } = render(<RankingPage />);
  await screen.findByText('67P');
  const delays = () =>
    [...container.querySelectorAll<HTMLElement>('.ranking-place')].map(
      (card) => card.style.animationDelay
    );
  expect(delays()).toEqual(['600ms', '1000ms', '300ms']);
  choose('월간');
  expect(screen.queryByText('67P')).toBeNull();
  await screen.findByText('이번 달 내 순위');
  expect(get.mock.calls.map((call) => call[0])).toEqual(['/ranking', '/ranking/month']);
  expect(screen.getByText('2026.12.31')).toBeTruthy();
  expect(screen.getByText('5P')).toBeTruthy();
  expect(screen.getAllByText('31')).toHaveLength(2);
  expect(screen.getAllByText('2nd')).toHaveLength(2);
  expect(screen.getAllByText('19P')).toHaveLength(2);
  expect(screen.getByText('4')).toBeTruthy();
  expect(delays()).toEqual(['0ms', '0ms', '0ms']);
});

test('늦게 온 월간 응답이 돌아온 학기 순위를 덮지 않는다', async () => {
  let finish!: (value: unknown) => void;
  get
    .mockResolvedValueOnce(response(false))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValueOnce(response(false, [107]));
  render(<RankingPage />);
  await screen.findByText('23P');
  choose('월간');
  choose('학기');
  await screen.findByText('107P');
  await act(async () => finish(response(true, [999])));
  expect(get.mock.calls[1][1].signal.aborted).toBe(true);
  expect(screen.queryByText('999P')).toBeNull();
  expect(screen.getByText('2026.12.15')).toBeTruthy();
});

test('0점과 음수는 시상대에 오르지 않고 숨긴 사용자는 내 순위도 노출하지 않는다', async () => {
  get
    .mockResolvedValueOnce(response(false, [0, -1], 0, 1))
    .mockResolvedValueOnce(response(true, [7], 0, -1));
  render(<RankingPage />);
  await screen.findByText('아직 집계된 순위가 없습니다.');
  expect(screen.getAllByText('–')).toHaveLength(2);
  expect(screen.getAllByText('0P')).toHaveLength(1);
  choose('월간');
  await screen.findByText('7P');
  expect(screen.queryByText('이번 달 내 순위')).toBeNull();
});

test('실패 후 선택 기간으로 재시도하고 20명까지 펼친다', async () => {
  get
    .mockResolvedValueOnce(response(false))
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(
      response(
        true,
        Array.from({ length: 20 }, (_, i) => 100 - i)
      )
    );
  render(<RankingPage />);
  await screen.findByText('23P');
  choose('월간');
  await screen.findByRole('alert');
  choose('다시 시도');
  await screen.findByText('100P');
  expect(get.mock.calls[2][0]).toBe('/ranking/month');
  expect(screen.queryByText('81P')).toBeNull();
  choose('전체보기');
  expect(screen.getByText('81P')).toBeTruthy();
});

test('마라톤 준비 배지 다섯 종류는 선택할 수 없다', () => {
  render(<MarathonPreviews />);
  expect(screen.getAllByText('준비 중')).toHaveLength(5);
  expect(screen.queryByRole('button')).toBeNull();
});

test('마감 후 탈퇴자가 있어도 확정 순위와 목록을 유지한다', async () => {
  const data = response(false, [12, 10, 9]);
  data.data.result.top20.forEach((member, i) => Object.assign(member, {finalRank: i + 2}));
  get.mockResolvedValueOnce(data);
  render(<RankingPage />);
  await screen.findByText('12P');
  expect(screen.queryByText('1st')).toBeNull();
  expect(screen.getByText('2nd')).toBeTruthy();
  expect(screen.getByText('3rd')).toBeTruthy();
  expect(screen.getByText('4')).toBeTruthy();
  expect(screen.getByText('9P')).toBeTruthy();
});

test('2위 탈퇴 후 공동 3위 두 명 모두 시상대에 남는다', async () => {
  const data = response(false, [20, 10, 10, 7]);
  data.data.result.top20.forEach((member, i) => Object.assign(member, {finalRank: [1, 3, 3, 5][i]}));
  get.mockResolvedValueOnce(data);
  render(<RankingPage />);
  await screen.findByText('20P');
  expect(screen.getAllByText('3rd')).toHaveLength(2);
  expect(screen.getByText('7P')).toBeTruthy();
});
