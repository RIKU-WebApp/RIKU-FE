import { useHonorRelease } from '../features/improvements/honorRelease';
import { ProfileTrigger } from '../features/improvements/MemberProfile';
import { useEffect, useState } from 'react';
import defaultProfileImg from '@assets/default_profile.png';
import rikuHorn_left from '@assets/RankingPage/rikuHorn_left.svg';
import rikuHorn_right from '@assets/RankingPage/rikuHorn_right.svg';
import customAxios from '@shared/lib/customAxios';
import '@features/ranking/period.css';
import { monthlyWindow } from '@features/ranking/period';

import type { SimpleUserInfo } from '../types/RankingPageTypes';

interface Ranking {
  startDate: string;
  endDate: string | null;
  top20: SimpleUserInfo[];
  userPoints?: SimpleUserInfo | null;
  userRanking: number;
}

function RankingPage() {
  const [monthly, setMonthly] = useState(false);
  const [month, setMonth] = useState(() => monthlyWindow());
  const [switched, setSwitched] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<Partial<Record<'month' | 'semester', Ranking>>>({});
  const issued = useHonorRelease();
  const semesterIssued = !monthly && issued;
  const mode = monthly ? 'month' : 'semester';
  const result = results[mode];

  function selectPeriod(next: boolean) {
    if (monthly === next) return;
    setFailed(false);
    setSwitched(true);
    if (next) {
      const now = monthlyWindow();
      if (now.startDate !== month.startDate)
        setResults((previous) => ({ semester: previous.semester }));
      setMonth(now);
    }
    setMonthly(next);
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    customAxios
      .get(mode === 'month' ? '/ranking/month' : '/ranking', { signal })
      .then(({ data }) => {
        if (signal.aborted) return;
        if (!data?.result?.startDate || !Array.isArray(data.result.top20)) throw new Error();
        setResults((previous) => ({ ...previous, [mode]: data.result }));
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [mode, month.startDate, attempt, semesterIssued]);

  useEffect(() => {
    if (!monthly) return;
    const update = () => {
      const next = monthlyWindow();
      if (next.startDate !== month.startDate) {
        setResults((previous) => ({ semester: previous.semester }));
        setMonth(next);
      }
    };
    update();
    const interval = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', update);
    };
  }, [monthly, month.startDate]);

  const buttonClass = (active: boolean) =>
    'relative rounded-xl text-[15px] font-semibold transition-colors duration-150 delay-100 focus-visible:outline focus-visible:-outline-offset-4 ' +
    (active ? 'text-kuDarkGreen' : 'text-white');

  return (
    <div className="min-h-screen bg-kuDarkGreen px-4 pt-[72px] pb-24">
      <div className="w-full max-w-sm mx-auto">
        <div
          className="flex justify-center items-center gap-1.5 mb-2 h-5 text-sm font-medium text-white/70 tabular-nums"
          aria-live="polite"
        >
          {result && !failed && (
            <>
              <time dateTime={result.startDate}>{result.startDate.replace(/-/g, '.')}</time>
              <span>~</span>
              {result.endDate && (
                <time dateTime={result.endDate}>{result.endDate.replace(/-/g, '.')}</time>
              )}
            </>
          )}
        </div>
        <div
          role="group"
          aria-label="순위 집계 기간"
          className="relative isolate mx-auto grid h-10 w-full max-w-[264px] grid-cols-3 overflow-hidden rounded-xl border border-white"
        >
          <span
            aria-hidden="true"
            className="ranking-slide pointer-events-none absolute inset-y-0 left-0 w-2/3 rounded-[10px] bg-white"
            data-monthly={monthly}
          />
          <button
            type="button"
            aria-pressed={!monthly}
            className={buttonClass(!monthly)}
            onClick={() => selectPeriod(false)}
          >
            학기
          </button>
          <h1 className="relative flex items-center justify-center font-semibold text-kuDarkGreen">
            Top 3
          </h1>
          <button
            type="button"
            aria-pressed={monthly}
            className={buttonClass(monthly)}
            onClick={() => selectPeriod(true)}
          >
            월간
          </button>
        </div>
        {failed ? (
          <div role="alert" className="text-center mt-12 text-white">
            <p>순위를 불러오지 못했습니다.</p>
            <button
              type="button"
              className="mt-4 bg-kuLightGreen text-kuDarkGreen px-5 py-2 rounded-xl"
              onClick={() => setAttempt((a) => a + 1)}
            >
              다시 시도
            </button>
          </div>
        ) : result ? (
          <RankingList result={result} monthly={monthly} switched={switched} />
        ) : (
          <p role="status" className="ranking-loading min-h-screen pt-12 text-center text-white">
            순위를 불러오는 중입니다.
          </p>
        )}
      </div>
    </div>
  );
}

function RankingList({
  result,
  monthly,
  switched,
}: {
  result: Ranking;
  monthly: boolean;
  switched: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { userPoints: myInfo } = result;
  const myRankingInfo = myInfo && myInfo.totalPoints > 0 ? result.userRanking : null;
  let rank = 0;
  const top20 = result.top20
    .filter((member) => member.totalPoints > 0)
    .map((member, index, members) => {
      if (!index || members[index - 1].totalPoints !== member.totalPoints) rank = index + 1;
      return { ...member, rank: member.finalRank ?? rank };
    });
  // Keep vacant positions when a finalist is no longer visible. Ties still share a rank.
  const podium: Array<(typeof top20)[number] | null> = [null, null, null];
  let shown = 0;
  for (const member of top20) {
    if (member.rank > 3 || shown === 3) break;
    const preferred = member.rank - 1;
    const next = podium.indexOf(null, preferred);
    const slot = next < 0 ? podium.indexOf(null) : next;
    podium[slot] = member;
    shown++;
  }
  const viewCount = expanded ? top20.length : 10;
  return (
    <>
      {top20.length > 0 ? (
        <div className="w-full mb-7">
          <div
            key={monthly ? 'month' : 'semester'}
            className="flex flex-row justify-between items-end my-4 gap-3"
          >
            {([1, 0, 2] as const).map((index) => {
              const member = podium[index];
              if (!member) return <div key={index} className="flex-1" aria-hidden="true" />;
              return (
                <div
                  key={index}
                  className="ranking-place flex flex-1 min-w-0 flex-col items-center"
                  data-switch={switched}
                  style={{ animationDelay: switched ? '0ms' : [1000, 600, 300][index] + 'ms' }}
                >
                  <div className="flex items-center justify-center gap-1 mb-1">
                    {member.rank === 1 && <img src={rikuHorn_left} alt="" className="w-5 h-7" />}
                    <span
                      className={
                        'text-2xl font-bold ' +
                        (member.rank === 1 ? 'text-yellow-200' : 'text-whiteSmoke')
                      }
                    >
                      {['1st', '2nd', '3rd'][member.rank - 1]}
                    </span>
                    {member.rank === 1 && <img src={rikuHorn_right} alt="" className="w-5 h-7" />}
                  </div>
                  <ProfileTrigger
                    userId={member.userId}
                    name={member.userName}
                    className="w-full aspect-square bg-gray-300 rounded-full flex items-center justify-center border-[6px] border-kuBeige overflow-hidden z-10"
                  >
                    <img
                      src={member.userProfileImg ?? defaultProfileImg}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  </ProfileTrigger>
                  <div
                    className={
                      'w-full bg-kuBeige rounded-xl -mt-4 pt-4 text-center ' +
                      ['pb-14', 'pb-8', 'pb-4'][member.rank - 1]
                    }
                  >
                    <ProfileTrigger
                      userId={member.userId}
                      name={member.userName}
                      className="text-lg font-bold text-black max-w-full truncate"
                    >
                      {member.userName}
                    </ProfileTrigger>
                    <span className="block text-sm text-kuDarkGreen font-semibold">
                      {member.totalPoints}P
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p role="status" className="text-center text-white py-14">
          아직 집계된 순위가 없습니다.
        </p>
      )}

      {myInfo && result.userRanking > 0 && (
        <div className="w-full max-w-sm text-left mb-4 px-2">
          <span className="text-xl font-bold pr-4 text-whiteSmoke">
            {monthly ? '이번 달' : '이번 학기'} 내 순위
          </span>
          <span className="text-xl font-bold pr-4 text-whiteSmoke">|</span>
          <span className="text-xl font-bold text-kuLightGreen">{myRankingInfo ?? '–'}</span>
        </div>
      )}

      {/* 자신의 랭킹을 표시하는 카드 섹션 */}
      {myInfo && result.userRanking > 0 && (
        <div className="w-full max-w-sm bg-kuLightGray rounded-xl flex flex-row justify-between items-center px-3 py-2 mb-6">
          <div className="flex flex-row flex-start items-center min-w-0 mr-2">
            <span className="text-kuDarkGray text-base font-bold mr-4">{myRankingInfo ?? '–'}</span>
            <ProfileTrigger
              userId={myInfo.userId}
              name={myInfo.userName}
              className="inline-flex min-w-0 items-center"
            >
              <img
                src={myInfo.userProfileImg ?? defaultProfileImg}
                alt=""
                className="w-16 h-16 rounded-full mr-4 object-cover shrink-0"
              />
              <span className="truncate text-black text-xl font-bold">{myInfo.userName}</span>
            </ProfileTrigger>
          </div>
          <span className="text-kuDarkGreen text-xl font-bold mr-3 shrink-0">
            {myInfo.totalPoints}P
          </span>
        </div>
      )}

      {/* 그 밑의 4위부터 회원들 랭킹 프로필 카드 */}
      {top20.slice(shown, viewCount).map((user) => (
        <div
          key={user.userId}
          className="w-full max-w-sm bg-kuWarmGray rounded-xl flex flex-row justify-between items-center px-3 py-2 mb-2"
        >
          <div className="flex flex-row items-center min-w-0 mr-2">
            <span className="text-kuDarkGray text-sm font-bold mr-4">{user.rank}</span>
            <ProfileTrigger
              userId={user.userId}
              name={user.userName}
              className="inline-flex min-w-0 items-center"
            >
              <img
                src={user.userProfileImg ?? defaultProfileImg}
                alt=""
                className="w-12 h-12 rounded-full mr-4 object-cover shrink-0"
              />
              <span className="truncate text-black text-base">{user.userName}</span>
            </ProfileTrigger>
          </div>
          <span className="text-kuDarkGreen text-base font-semibold mr-3">{user.totalPoints}P</span>
        </div>
      ))}

      {top20.length > 10 && (
        <button
          type="button"
          aria-expanded={expanded}
          className="w-full bg-kuBeige rounded-xl text-center py-2 mt-4 hover:bg-opacity-90 transition-colors"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '간략히 보기' : '전체보기'}
        </button>
      )}
    </>
  );
}

export default RankingPage;
