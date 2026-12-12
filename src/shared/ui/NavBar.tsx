import { MdDirectionsRun } from 'react-icons/md';
import useNavBar from '@shared/hooks/useNavBar';
import MainIcon from '@assets/navi-icon/main-icon.svg?react';
import CalendarIcon from '@assets/navi-icon/calendar-icon.svg?react';
import RankingIcon from '@assets/navi-icon/ranking-icon.svg?react';
import MyPageIcon from '@assets/navi-icon/mypage-icon.svg?react';

const tabs = [
  ['main', '홈', MainIcon],
  ['schedule', '일정', CalendarIcon],
  ['gps', 'GPS 러닝', MdDirectionsRun],
  ['ranking', '순위', RankingIcon],
  ['mypage', '마이페이지', MyPageIcon],
] as const;

export default function NavBar({ onMeasure }: { onMeasure?: () => void }) {
  const { selected, select } = useNavBar();
  return (
    <nav
      aria-label="하단 메뉴"
      className="fixed bottom-0 left-1/2 z-[1000] grid w-full max-w-[430px] -translate-x-1/2 grid-cols-5 border-t-[1.5px] border-gray-300 bg-white pb-[env(safe-area-inset-bottom)]"
    >
      {tabs.map(([tab, label, Icon]) => (
        <button
          key={tab}
          type="button"
          aria-current={selected === tab ? 'page' : undefined}
          className={`flex h-16 min-w-0 flex-col items-center justify-center whitespace-nowrap text-xs ${selected === tab ? 'font-bold text-kuDarkGreen' : 'text-gray-400'}`}
          onClick={() => (tab === 'gps' && onMeasure ? onMeasure() : select(tab))}
        >
          <Icon aria-hidden="true" className="h-6 w-6" />
          {label}
        </button>
      ))}
    </nav>
  );
}
