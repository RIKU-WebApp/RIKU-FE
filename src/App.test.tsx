// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import App from './app/App';

afterEach(cleanup);

test('가입 전 시작 화면에서 로그인 화면으로 이동한다', async () => {
  window.history.replaceState({}, '', '/');
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: '시작하기' }));
  expect(await screen.findByPlaceholderText('학번(ID)')).toBeTruthy();
  expect(window.location.pathname).toBe('/login');
});
