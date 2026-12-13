// Keep the published artwork until the semester ledger is settled.
import { PatchFrame } from './BadgePatch';
import { compactMedalPeriod, rankPalette, LegacyTermMark, type RankMedal } from './RankMedals';
import type { ReactNode } from 'react';

// These are artwork seasons. Future seasons here are not settlement dates.
const rankSeasons = [
  {term:'25 S2',start:'2025-09-01',month:'2025-09-01',name:'첫 출발',note:'첫 학기 기록을 알리는 스타트 깃발.'},
  {term:'26 S1',start:'2026-03-02',month:'2026-03-01',name:'봄 트랙',note:'크기가 다른 두 잎이 나란히 돋는 봄.'},
  {term:'26 S2',start:'2026-08-31',month:'2026-09-01',name:'억새',note:'바람에 휘어진 줄기와 은빛 이삭.'},
] as const;

function rankSeason(m:RankMedal){
  // A monthly podium represents the entire month. August 2026 stays a spring
  // season edition; the semester podium starting on Aug 31 gets the fall motif.
  const key=m.kind==='MONTH'?'month':'start';
  return [...rankSeasons].reverse().find(s=>m.start>=s[key]);
}

function SeasonMark({medal,accent,light}:{medal:RankMedal;accent:string;light:string}){
  const s=rankSeason(medal);
  if(!s)return null;
  const art={
    '26 S2':<g>
      <path d="M19 61Q21 47 32 34M21 60q4-8 10-11" fill="none" stroke={accent} strokeWidth="1.9" strokeLinecap="round"/>
      <path d="M21 51q-1-7 3-12l.2 5q1-6 6-10l-1.1 4.5 5-5q-1.8 7-6.1 10l3.6-1.2q-3 6-10.7 9.7Z" fill={light}/>
      <path d="M23 56q1-9 11-12-2 8-11 12Z" fill={accent}/>
    </g>,
    '25 S2':<g transform="translate(26 49) scale(.97) translate(-26 -49)"><path d="M19.5 61V37" fill="none" stroke={accent} strokeWidth="2.8"/><path d="M21 37c5-4 7 3 13-1l-3 10c-4 4-6-3-10 0Z" fill={light}/></g>,
    '26 S1':<><path d="M20 55q-2-15 11-21 1 13-11 21Z" fill={accent}/><path d="M22 61q1-9 11-11-2 8-11 11Z" fill={light}/></>,
  }[s.term];
  return <g>{art}<g transform="translate(100 0) scale(-1 1)">{art}</g></g>;
}

const digits: Record<number,string> = {
  1: 'M40 39l11-8v34m-11 0h22',
  2: 'M37 38l6-7h15l6 6v8L37 64v1h27',
  3: 'M37 31h25L47 47h9l8 7v5l-7 6H37',
};

function SemesterStar({accent,light}:{accent:string;light:string}) {
  return <g transform="translate(0 -2)" strokeLinejoin="round">
    <path d="m50 13 2.8 5.5 6 .9-4.4 4.2 1.1 5.9-5.5-3-5.5 3 1.1-5.9-4.4-4.2 6-.9z"
      fill={light} stroke={accent} strokeWidth="1.2"/>
    <path d="m35 21-3-1m5-2-2-2m30 5 3-1m-5-2 2-2" fill="none" stroke={accent} strokeWidth="1.6" strokeLinecap="round"/>
  </g>;
}

function PeriodStamp({medal, ink, base}:{medal:RankMedal;ink:string;base:string}){
  const [year, period] = compactMedalPeriod(medal).split('/');
  const semester = medal.kind === 'SEMESTER';
  const y=semester ? 88 : 82;
  return <g>
    {!semester && <rect x="29" y={y-11} width="42" height="14" rx="4" fill={base}/>}
    <text fill={ink} fontFamily="system-ui,sans-serif" fontSize={semester ? 16 : 13.5} fontWeight="700"
      style={{fontVariantNumeric:'tabular-nums'}} y={y}>
      <tspan x="47.5" textAnchor="end">{year}</tspan>{' '}
      <tspan x="52.5" textAnchor="start">{period}</tspan>
    </text>
  </g>;
}

export function PreviousRankPatch({medal, stamped=true, edgeDetail}:{medal:RankMedal;stamped?:boolean;edgeDetail?:ReactNode}) {
  const semester = medal.kind === 'SEMESTER';
  const palette = rankPalette(medal);
  const [base,accent,light] = palette;
  return <PatchFrame motif={semester?'flag':'track'} palette={palette} rankFrame={semester?'semester':'monthly'}>
      {semester ? <>
        <SemesterStar accent={accent} light={light}/>
        <path d={stamped?"m28 66 9 5-1 3-8-5zm44 0-9 5 1 3 8-5z":"m26 65 24 13 24-13v5L50 83 26 70z"} fill={accent}/>
        {!stamped && <path d="m38 80 12 7 12-7" stroke={light} strokeWidth="1.5" fill="none"/>}
      </> : <g stroke={accent} fill="none" transform="rotate(-12 50 50)">
        <rect x="16" y="24" width="68" height="51" rx="23" strokeWidth="2.2"/>
        <path d="M21 42q3-14 18-15h18m22 31q-4 14-19 14H42" strokeWidth="1.3"/>
        <path d="m34 24 .5 5m4-6 .5 5" stroke={light} strokeWidth="2"/>
      </g>}
      {edgeDetail ?? (rankSeason(medal) ? <SeasonMark medal={medal} accent={accent} light={light}/> : <LegacyTermMark medal={medal} accent={accent}/>)}
      <path d={digits[medal.place]} transform={stamped?'translate(0 -1.5)':semester?'translate(0 2)':undefined}
        fill="none" stroke={light} strokeWidth="6.3" strokeLinecap="square" strokeLinejoin="bevel"/>
      {stamped && <PeriodStamp medal={medal} ink={light} base={base}/>}
      {!semester && !stamped && <path d="M43 82h14" stroke={accent} strokeWidth="2"/>}
    </PatchFrame>;
}
