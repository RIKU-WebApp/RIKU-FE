import type {RankMedal} from './RankMedals';

// Artwork boundaries only: these never schedule ranking settlement or award future badges.
export const rankSeasons = [
  {term:'25 S1',start:'2025-03-01',month:'2025-03-01',name:'첫 여명',note:'반원 해가 떠오르는 첫 기록.'},
  {term:'25 S2',start:'2025-09-01',month:'2025-09-01',name:'첫 출발',note:'첫 학기 기록을 알리는 스타트 깃발.'},
  {term:'26 S1',start:'2026-03-02',month:'2026-03-01',name:'봄 트랙',note:'크기가 다른 두 잎이 나란히 돋는 봄.'},
  {term:'26 S2',start:'2026-08-31',month:'2026-09-01',name:'억새',note:'바람에 휘어진 줄기와 은빛 이삭.'},
  {term:'27 S1',start:'2027-03-01',month:'2027-03-01',name:'도약의 날개',note:'힘차게 펼친 날개.'},
  {term:'27 S2',start:'2027-09-01',month:'2027-09-01',name:'북극성',note:'밤하늘을 밝히는 별.'},
  {term:'28 S1',start:'2028-03-01',month:'2028-03-01',name:'야간성화',note:'밤을 밝히는 불꽃.'},
  {term:'28 S2',start:'2028-09-01',month:'2028-09-01',name:'설산 봉우리',note:'눈 덮인 봉우리.'},
] as const;

export function rankSeason(m:RankMedal){
  // Monthly editions retain calendar-month boundaries, including August 2026.
  const key=m.kind==='MONTH'?'month':'start';
  return [...rankSeasons].reverse().find(s=>m.start>=s[key]);
}

export function SeasonMark({medal,accent,light,base}:{medal:RankMedal;accent:string;light:string;base:string}){
  const s=rankSeason(medal);
  if(!s)return null;
  const art={
    '25 S1':<g>
        <path d="M16.5 49a7 7 0 0 1 14 0Z" fill={light}/>
        <path d="M23.5 38.5v-3M17 41.5l-2-2M30 41.5l2-2" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round"/>
        <path d="M15.5 53h16M18 57.5h11" fill="none" stroke={accent} strokeWidth="2.2" strokeLinecap="round"/>
      </g>,
    '25 S2':<g>
        <path d="M18 61.5V35.5M15.5 61.5h5" fill="none" stroke={accent} strokeWidth="2.3" strokeLinecap="round"/>
        <circle cx="18" cy="34" r="1.7" fill={light}/>
        <path d="M19.5 36.5c4.5-3.6 6.8 2.6 12.2-1l-2.6 10.2c-4.2 3.4-6.2-2.6-9.6 0Z" fill={light}/>
        <path d="M20.8 41.5c3.4-2.1 5.3 1.7 8.9-.6" fill="none" stroke={base} strokeWidth="1.4" strokeLinecap="round" opacity=".75"/>
      </g>,
    '26 S1':<g>
        <path d="M18.5 55.5q-2.2-15 11.2-21 1 13-11.2 21Z" fill={accent}/>
        <path d="M20.5 61.5q1.1-9 11-11-2 8-11 11Z" fill={light}/>
      </g>,
    '26 S2':<g>
        <path d="M16 62Q18 47 29.5 32.5M18.5 61q4-9 10.5-12.5" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round"/>
        <path d="M18.5 51Q16.5 43 21.5 36.5L21.5 41.5Q23.5 35 29.5 31.5L28 36.5L32.2 33Q30.5 40.5 25.5 44.5L29.8 42.8Q26.5 49 18.5 51Z" fill={light}/>
        <path d="M18 59.5Q21 49.5 31.5 47.5Q28 56 18 59.5Z" fill={accent}/>
      </g>,
    '27 S1':<g>
        <path d="M31 44Q23 36 14.5 31.5Q17.5 39 24.5 43L15.8 41.8Q19 48.5 25.5 51L18.8 50.8Q22.5 57 31 59.5Q29.5 51.5 31 44Z" fill={light}/>
        <path d="M29.5 47.5Q24 41.5 18 37.5M29.5 54Q25 49.5 20.8 47" fill="none" stroke={accent} strokeWidth="1.65" strokeLinecap="round"/>
      </g>,
    '27 S2':<g>
        <path d="M23.5 33.5Q24.8 42.2 32 44Q24.8 45.8 23.5 54.5Q22.2 45.8 15 44Q22.2 42.2 23.5 33.5Z" fill={light}/>
        <path d="M23.5 41l2 3-2 3-2-3Z" fill={accent}/>
        <path d="M25.5 53Q26.3 56.5 29.5 57.5Q26.3 58.5 25.5 62Q24.7 58.5 21.5 57.5Q24.7 56.5 25.5 53Z" fill={accent}/>
        <circle cx="17.5" cy="55.5" r="1.5" fill={light}/>
      </g>,
    '28 S1':<g>
        <path d="M23.5 34C28.8 41.5 31 47 29.5 53C28.3 57.8 25.8 60.2 23.5 61C21.2 60.2 18.7 57.8 17.5 53C16 47 19 42 20.8 39C20.8 42.2 22.2 43.2 22.8 41.2C22.4 38 22.7 36 23.5 34Z" fill={light}/>
        <path d="M23.5 45.5C26.2 49.8 26.8 54.5 23.5 58.2C20.2 54.5 20.8 49.8 23.5 45.5Z" fill={accent}/>
      </g>,
    '28 S2':<g>
        <path d="M15.5 57.5L22.2 36.8L26.5 47L28.8 42.2L31.8 57.5Z" fill={accent}/>
        <path d="M22.2 36.8L24.8 43.3L22.7 42.1L21 44L19.4 45.2Z" fill={light}/>
        <path d="M28.8 42.2L30.1 48L28.6 46.8L27.5 47.8Z" fill={light}/>
        <path d="M15.8 60.2h15.6" fill="none" stroke={light} strokeWidth="1.5" strokeLinecap="round"/>
      </g>,
  }[s.term];
  const mark = medal.kind === 'MONTH'
    ? <g transform="translate(25.5 47) scale(.72) translate(-24 -47)">{art}</g> : <g transform="translate(26 48) scale(.80) translate(-24 -47)">{art}</g>;
  return <g>{mark}<g transform="translate(100 0) scale(-1 1)">{mark}</g></g>;
}
