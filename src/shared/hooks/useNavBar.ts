import { useNavigate, useLocation } from 'react-router-dom';
import { tabHistory, setTabHistory } from '../utils/tabHistory';

const paths = {
  main: '/tab/main',
  schedule: '/tab/schedule-page',
  gps: '/record/gps',
  ranking: '/tab/ranking-page',
  mypage: '/tab/my-page',
};

type Tab = keyof typeof paths;

export default function useNavBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const selected = (Object.keys(paths) as Tab[]).find((tab) => paths[tab] === pathname) ?? 'main';

  function select(tab: Tab) {
    if (tab === 'main') {
      if (pathname === tabHistory.home) setTabHistory('home', paths.main);
      if (pathname !== tabHistory.home) navigate(tabHistory.home);
    } else if (tab === 'gps') {
      if (selected !== 'gps') navigate(paths.gps, { state: { fromTab: pathname } });
    } else if (tab !== selected) {
      navigate(paths[tab]);
    }
  }

  return { selected, select };
}
