import { useId, type ReactNode } from 'react';

// Award artwork has its own frame so ordinary activity badges keep their geometry.
export function RankMedalFrame({ semester, palette: [base, accent, light], children }: {
  semester: boolean; palette: string[]; children: ReactNode;
}) {
  const gradient = 'rank-' + useId().replace(/:/g, '');
  const frame = semester
    ? 'M10 18Q50 -1 90 18V69Q90 90 50 108Q10 90 10 69Z'
    : 'M50 6.2A43.8 43.8 0 1 1 49.99 6.2Z';
  // Keep the card ratio at 1:1.02 and shrink the complete shield around its center.
  return <svg className="patch-art" aria-hidden="true"
    viewBox={semester ? '-12.25 -5.825 124.5 126.99' : '-3.5 -4.57 107 109.14'}>
    <defs><linearGradient id={gradient} x2="1" y2="1" gradientUnits="objectBoundingBox">
      <stop stopColor={light}/><stop offset=".35" stopColor={accent}/>
      <stop offset=".56" stopColor={light}/><stop offset="1" stopColor={accent}/>
    </linearGradient></defs>
    <path d={frame} transform="translate(-3.1 -3.1) scale(1.062)" fill="none"
      stroke={base} strokeWidth="1.65" strokeLinejoin="round"/>
    <path d={frame} fill={`url(#${gradient})`} stroke={base} strokeWidth="1.4"/>
    <path d={frame} transform={semester ? 'translate(4.5 4.5) scale(.91)' : 'translate(4.1 4.1) scale(.918)'} fill={base}/>
    <path d={frame} transform={semester ? 'translate(7 7) scale(.86)' : 'translate(6.4 6.4) scale(.872)'}
      fill="none" stroke={light} strokeWidth="1" strokeDasharray="2.4 2.6" opacity={semester ? '.78' : '.76'}/>
    {children}
  </svg>;
}
