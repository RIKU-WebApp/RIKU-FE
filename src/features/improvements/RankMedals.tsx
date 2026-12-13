import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {rankSeason, SeasonMark} from './rankSeasons';
import { PreviousRankPatch } from './PreviousRankPatch';
import { useHonorRelease } from './honorRelease';
import { HonorStar, metals } from './BadgePatch';
import { RankMedalFrame } from './RankMedalFrame';

export type RankMedal = {kind:'MONTH'|'SEMESTER';start:string;achievedOn:string;place:number;issuedOn?:string};


export const sampleMedals: RankMedal[] = [
  {kind:'SEMESTER',start:'2025-09-01',achievedOn:'2026-03-01',issuedOn:'2026-11-07',place:2},
  {kind:'MONTH',start:'2026-10-01',achievedOn:'2026-10-31',issuedOn:'2026-11-07',place:1},
  {kind:'MONTH',start:'2026-09-01',achievedOn:'2026-09-30',issuedOn:'2026-11-07',place:3},
];

export function medalPeriod(m:RankMedal) {
  const [year,month]=m.start.split('-').map(Number);
  return m.kind==='MONTH' ? year+'년 '+month+'월' : year+'년 '+(month<8?1:2)+'학기';
}
export function medalRange(m: RankMedal) {
  return m.start.replace(/-/g, '.') + ' ~ ' + m.achievedOn.replace(/-/g, '.');
}
// Draw the bib numbers as paths so they keep the same proportions in the offline catalog.
const digits: Record<number,string> = {
  1: 'M40.5 38.5l10.5-8v34m-10.5 0h21',
  2: 'M38.5 37.5l5.5-7h13l5.5 6.5v8L38.5 63.5v1h24',
  3: 'M38.5 30.5h23L47.5 46.5h8.5l6.5 6.5v5.5l-6 6H38.5',
};

function SemesterStar({accent,light,shieldBase}:{accent:string;light:string;shieldBase?:string}) {
  return <g transform="translate(0 -2)" strokeLinejoin="round">
    {shieldBase ? <HonorStar ink={light} shieldBase={shieldBase}/> : <path d="m50 13 2.8 5.5 6 .9-4.4 4.2 1.1 5.9-5.5-3-5.5 3 1.1-5.9-4.4-4.2 6-.9z"
      fill={light} stroke={accent} strokeWidth="1.2"/>}
    <path d="m35 21-3-1m5-2-2-2m30 5 3-1m-5-2 2-2" fill="none" stroke={accent} strokeWidth="1.6" strokeLinecap="round"/>
  </g>;
}

export function compactMedalPeriod(medal: RankMedal) {
  const [year, month] = medal.start.split('-');
  const period = medal.kind === 'SEMESTER' ? (Number(month) < 8 ? 'S1' : 'S2') : month;
  return year.slice(-2) + '/' + period;
}

function PeriodStamp({medal, ink, base}:{medal:RankMedal;ink:string;base:string}){
  const [year, period] = compactMedalPeriod(medal).split('/');
  const semester = medal.kind === 'SEMESTER';
  const y=semester ? 91 : 82;
  return <g>
    {!semester && <rect x="29" y={y-11} width="42" height="14" rx="4" fill={base}/>}
    <text fill={ink} fontFamily="system-ui,sans-serif" fontSize={semester ? 16 : 13.8} fontWeight="800"
      style={{fontVariantNumeric:'tabular-nums'}} y={y}>
      <tspan x="47.5" textAnchor="end">{year}</tspan>{' '}
      <tspan x="52.5" textAnchor="start">{period}</tspan>
    </text>
  </g>;
}

export function rankPalette(medal: RankMedal) {
  return metals[(medal.kind === 'SEMESTER' ? 6 : 3) - medal.place];
}

// Monthly patches share their term's edge motif. Keep the number and date area clear.
const termMarks = [
  'M20 55q7-6 11-21q-12 4-11 21Zm0 0 8-15', // leaf
  'm20 38 10 6-10 6m0 0 10 6-10 6',          // switchbacks
  'M21 59V39l10-5v14l-10 5m1-8 8-4',         // pennant
  'M19 54q1-12 6-8t6-10m-12 25q1-12 6-8t6-10', // waves
];

export function LegacyTermMark({medal, accent}: {medal: RankMedal; accent: string}) {
  const [year, month] = medal.start.split('-').map(Number);
  const schoolYear = month < 3 ? year - 1 : year;
  const secondTerm = month >= 9 || month < 3;
  const index = (schoolYear * 2 + Number(secondTerm)) % termMarks.length;
  return <g fill="none" stroke={accent} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d={termMarks[index]}/><path d={termMarks[index]} transform="translate(100 0) scale(-1 1)"/>
  </g>;
}

type RankPatchProps = {medal: RankMedal; stamped?: boolean; edgeDetail?: ReactNode};

export function RankPatch(props: RankPatchProps) {
  const released = useHonorRelease();
  const currentTerm = props.medal.kind === 'SEMESTER' && props.medal.start === '2026-08-31';
  return released || currentTerm ? <NewRankPatch {...props}/> : <PreviousRankPatch {...props}/>;
}

export function NewRankPatch({medal, stamped=true, edgeDetail}:RankPatchProps) {
  const semester = medal.kind === 'SEMESTER';
  const first = semester && medal.place === 1;
  // Keep the original bib size. The foreground outline separates it from the star.
  const numeral = digits[medal.place];
  const digitTransform = stamped ? 'translate(0 -1.5)' : semester ? 'translate(0 2)' : undefined;
  const palette = rankPalette(medal);
  const [base,accent,light] = palette;
  return <RankMedalFrame semester={semester} palette={palette}>
      {semester ? <>
        <SemesterStar accent={accent} light={light} shieldBase={first ? base : undefined}/>
        <path d={stamped?"M22.5 68.2l12 6-1.4 2.8L21.5 71.2Z M77.5 68.2l-12 6 1.4 2.8L78.5 71.2Z":"m26 65 24 13 24-13v5L50 83 26 70z"} fill={accent}/>
        {stamped && <path d="M50 71.2l2 2-2 2-2-2Z" fill={accent}/>}
        {!stamped && <path d="m38 80 12 7 12-7" stroke={light} strokeWidth="1.5" fill="none"/>}
      </> : <g stroke={accent} fill="none" transform="rotate(-12 50 50)" opacity=".62">
        <rect x="17.5" y="25.5" width="65" height="46" rx="22" strokeWidth="2.1"/>
        <path d="M22.5 42q3-12.5 16.5-13.5h18m20.5 28.5q-4 12.5-17.5 12.5H42" strokeWidth="1.25"/>
        <path d="m34.5 25.5 .5 5m4-6 .5 5" stroke={light} strokeWidth="1.9"/>
      </g>}
      {edgeDetail ?? (rankSeason(medal) ? <SeasonMark medal={medal} accent={accent} light={light} base={base}/> : <LegacyTermMark medal={medal} accent={accent}/>)}
      <g transform={digitTransform} fill="none" strokeLinecap="square" strokeLinejoin="bevel">
        {first && <path d={numeral} stroke={base} strokeWidth="8.5"/>}
        <path d={numeral} stroke={light} strokeWidth="6.3"/>
      </g>
      {stamped && <PeriodStamp medal={medal} ink={light} base={base}/>}
      {!semester && !stamped && <path d="M43 82h14" stroke={accent} strokeWidth="2"/>}
    </RankMedalFrame>;
}

export function MedalCard({medal, stamped=true}:{medal:RankMedal;stamped?:boolean}) {
  const semester = medal.kind === 'SEMESTER';
  const [open,setOpen] = useState(false);
  return <><button type="button" className="honor-card" style={{'--edge':rankPalette(medal)[1]} as CSSProperties}
    aria-haspopup="dialog" aria-label={medalPeriod(medal)+' '+medal.place+'위 상세'} onClick={()=>setOpen(true)}>
    <RankPatch medal={medal} stamped={stamped}/>
    <strong>{semester?'학기':'월간'} {medal.place}위</strong>
    <span>{medalPeriod(medal)}</span>
  </button>{open && <MedalDetail medal={medal} stamped={stamped} close={()=>setOpen(false)}/>}</>;
}

function MedalDetail({medal,stamped,close}:{medal:RankMedal;stamped:boolean;close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(()=>{
    const el=ref.current;
    el?.showModal();
    return ()=>el?.close();
  },[]);
  return <dialog ref={ref} className="patch-sheet" aria-labelledby={heading} onCancel={close}
    onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div className="patch-sheet-body">
    <button className="sheet-close" type="button" onClick={close} aria-label="닫기">×</button>
    <RankPatch medal={medal} stamped={stamped}/>
    <h2 id={heading}>{medal.kind==='SEMESTER'?'학기':'월간'} {medal.place}위</h2>
    <p>{medalPeriod(medal)}</p>
    <div className="medal-dates">
    <span className="medal-range">{medalRange(medal)}</span>
    <small><time dateTime={medal.achievedOn}>{medal.achievedOn.replace(/-/g,'.')}</time> 달성</small>
    </div>
    </div>
  </dialog>;
}
