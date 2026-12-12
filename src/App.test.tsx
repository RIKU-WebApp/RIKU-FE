// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import NavBar from './shared/ui/NavBar';
import LocationGuide from './features/gps/LocationGuide';
import App from './app/App';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function CurrentPage() {
  const { pathname } = useLocation();
  return <output>{pathname}</output>;
}

test('하단의 다섯 메뉴는 경로와 현재 선택 표시가 일치한다', () => {
  render(
    <MemoryRouter initialEntries={['/tab/main']}>
      <NavBar />
      <CurrentPage />
    </MemoryRouter>
  );
  const tabs = screen.getAllByRole('button');
  expect(tabs.map((t) => t.textContent)).toEqual(['홈', '일정', 'GPS 러닝', '순위', '마이페이지']);
  for (const [i, path] of [
    '/tab/main',
    '/tab/schedule-page',
    '/record/gps',
    '/tab/ranking-page',
    '/tab/my-page',
  ].entries()) {
    fireEvent.click(tabs[i]);
    expect(screen.getByRole('status').textContent).toBe(path);
    expect(tabs.filter((t) => t.getAttribute('aria-current') === 'page')).toEqual([tabs[i]]);
  }
});

test.each([
  ['prompt', '시작할 때 위치를 허용해 주세요'],
  ['granted', '위치 권한이 허용됐어요'],
  ['denied', '위치 접근이 꺼져 있어요'],
  ['unknown', '설치 없이 바로 달릴 수 있어요'],
])('위치 권한 %s 상태를 안내할 때는 실제 위치를 요청하지 않는다', async (state, text) => {
  vi.stubGlobal('isSecureContext', true);
  const geo = { watchPosition: vi.fn(), getCurrentPosition: vi.fn() };
  const permission = Object.assign(new EventTarget(), { state });
  vi.stubGlobal('navigator', {
    geolocation: geo,
    permissions: {
      query: async () => {
        if (state === 'unknown') throw new TypeError('Unsupported');
        return permission;
      },
    },
  });
  render(<LocationGuide />);
  expect(await screen.findByText(text)).toBeTruthy();
  expect(geo.watchPosition).not.toHaveBeenCalled();
  expect(geo.getCurrentPosition).not.toHaveBeenCalled();
});

test.each([true, false])('위치 API를 쓸 수 없는 환경을 구별한다. 보안 연결 %s', async (secure) => {
  vi.stubGlobal('isSecureContext', secure);
  vi.stubGlobal('navigator', {});
  render(<LocationGuide />);
  expect(
    await screen.findByText(secure ? /이 화면에서 위치를 사용할 수 없어요/ : /보안 연결이 필요해요/)
  ).toBeTruthy();
});

test('가입 전 시작 화면에서 로그인 화면으로 이동한다', async () => {
  window.history.replaceState({}, '', '/');
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: '시작하기' }));
  expect(await screen.findByPlaceholderText('학번(ID)')).toBeTruthy();
  expect(window.location.pathname).toBe('/login');
});
