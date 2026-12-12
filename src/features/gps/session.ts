import { format } from 'date-fns';
import { jwtDecode } from 'jwt-decode';
import { getAccessToken, getSignedInUserId } from '@features/auth/api/tokenAuth';
import api from '@shared/lib/customAxios';

export type GpsSession = { owner: string; token: string; expiresAt: number; userId: string };

export function isCurrent(session: GpsSession) {
  return (
    getSignedInUserId() === session.userId &&
    getAccessToken() === session.token &&
    Date.now() < session.expiresAt
  );
}

// A validated session remains usable during rotation until its original expiry.
// A different account, logout or a malformed replacement must stop recording.
export function sameMember(session: GpsSession) {
  if (isCurrent(session)) return true;
  const token = getAccessToken();
  if (!token || getSignedInUserId() !== session.userId || Date.now() >= session.expiresAt)
    return false;
  try {
    const next = jwtDecode(token.replace(/^Bearer\s+/i, ''));
    return (
      next.sub === session.userId &&
      typeof next.exp === 'number' &&
      Number.isFinite(next.exp) &&
      next.exp * 1000 > Date.now()
    );
  } catch {
    return false;
  }
}

// Only use the identity on the request that the server actually authenticated.
// The interceptor may rotate credentials or a second tab may log out mid-request.
export async function verifySession(): Promise<GpsSession> {
  const userId = getSignedInUserId();
  const { data, config } = await api.get('/user/profile', {
    params: { date: format(new Date(), 'yyyy-MM-dd') },
    timeout: 10000,
  });
  const token = String(config.headers.Authorization ?? '');
  const { sub, sid, exp } = jwtDecode<{ sub: string; sid: string; exp: number }>(
    token.replace(/^Bearer\s+/i, '')
  );
  const owner = JSON.stringify([api.defaults.baseURL || location.origin, sub]);
  const session = { owner, token, expiresAt: exp * 1000, userId: sub };
  if (
    !data?.isSuccess ||
    !sid ||
    sid !== data.result?.studentId ||
    !sub ||
    sub !== userId ||
    !Number.isFinite(exp) ||
    !isCurrent(session)
  ) {
    throw new Error('로그인 계정을 확인할 수 없습니다.');
  }
  return session;
}
