import axios from 'axios';
import { AUTH_ENDPOINTS, AUTH_STORAGE_KEYS } from '@features/auth/constants';

interface JwtInfo {
  accessToken: string;
  refreshToken: string;
}

interface AuthResult {
  userId: number;
  studentId?: string;
  jwtInfo: JwtInfo;
}

interface ApiResponse<T> {
  isSuccess: boolean;
  responseCode: number;
  responseMessage: string;
  result: T;
}

const authAxios = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  timeout: 30000,
});

let reissueTokenPromise: Promise<boolean> | null = null;

export function normalizeAuthToken(value: string | null) {
  if (!value) return null;

  let token: unknown = value.trim();

  try {
    token = JSON.parse(token as string);
  } catch {
    // 현재 토큰은 일반 문자열이고, 기존 운영 앱은 JSON 문자열로 저장했다.
    if ((token as string).startsWith('"')) return null;
  }

  if (typeof token !== 'string') return null;

  const normalizedToken = token.trim();
  return normalizedToken && normalizedToken !== 'null' && normalizedToken !== 'undefined'
    ? normalizedToken
    : null;
}

function getStoredAuthToken(storageKey: string) {
  const storedToken = localStorage.getItem(storageKey);
  const token = normalizeAuthToken(storedToken);

  if (token === null) {
    if (storedToken !== null) localStorage.removeItem(storageKey);
  } else if (token !== storedToken) {
    localStorage.setItem(storageKey, token);
  }

  return token;
}

export function getAccessToken() {
  return getStoredAuthToken(AUTH_STORAGE_KEYS.accessToken);
}

export function getRefreshToken() {
  return getStoredAuthToken(AUTH_STORAGE_KEYS.refreshToken);
}

export function getSignedInUserId() {
  return localStorage.getItem(AUTH_STORAGE_KEYS.myId);
}

export function saveAuthResult(result: AuthResult) {
  localStorage.setItem(AUTH_STORAGE_KEYS.accessToken, result.jwtInfo.accessToken);
  localStorage.setItem(AUTH_STORAGE_KEYS.refreshToken, result.jwtInfo.refreshToken);
  localStorage.setItem(AUTH_STORAGE_KEYS.myId, String(result.userId));

  if (result.studentId) {
    localStorage.setItem(AUTH_STORAGE_KEYS.studentId, result.studentId);
  }
}

export function clearAuthStorage() {
  Object.values(AUTH_STORAGE_KEYS).forEach((storageKey) => {
    localStorage.removeItem(storageKey);
  });
}

async function requestReissueToken() {
  const refreshToken = getRefreshToken();

  if (!refreshToken) {
    clearAuthStorage();
    return false;
  }

  try {
    const response = await authAxios.post<ApiResponse<AuthResult>>(AUTH_ENDPOINTS.reissue, {
      refreshToken,
    });

    if (getRefreshToken() !== refreshToken) return Boolean(getAccessToken());
    if (!response.data.isSuccess || !response.data.result?.jwtInfo) return false;
    saveAuthResult(response.data.result);
    return true;
  } catch (error) {
    if (getRefreshToken() !== refreshToken) return Boolean(getAccessToken());
    if (axios.isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0)) {
      clearAuthStorage();
    }
    return false;
  }
}

export function reissueToken() {
  if (!reissueTokenPromise) {
    const original = getRefreshToken();
    const rotate = () => getRefreshToken() === original ? requestReissueToken() : Promise.resolve(Boolean(getAccessToken()));
    const task = async (): Promise<boolean> => globalThis.navigator?.locks
      ? await navigator.locks.request('riku-refresh', rotate) : await rotate();
    reissueTokenPromise = task().finally(() => {
      reissueTokenPromise = null;
    });
  }

  return reissueTokenPromise;
}

export async function logout() {
  const userId = getSignedInUserId();
  const revoke = async () => {
    if (getSignedInUserId() !== userId) return;
    const refreshToken = getRefreshToken();
    clearAuthStorage();
    if (refreshToken) {
      try {
        await authAxios.post(AUTH_ENDPOINTS.logout, { refreshToken });
      } catch {
        // 이미 이 브라우저에서 세션을 제거했다.
      }
    }
  };

  if (reissueTokenPromise) await reissueTokenPromise;
  if (globalThis.navigator?.locks) await navigator.locks.request('riku-refresh', revoke);
  else await revoke();
}
