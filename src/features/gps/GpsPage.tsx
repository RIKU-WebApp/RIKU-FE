import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { AUTH_STORAGE_KEYS } from '@features/auth/constants';
import { getRefreshToken, getSignedInUserId, reissueToken } from '@features/auth/api/tokenAuth';
import { isCurrent, sameMember, verifySession, type GpsSession } from './session';
import { paceSeconds } from './metrics';
import GpsWorkspace from './GpsWorkspace';
import type { RunSummary } from './storage';

export default function GpsPage() {
  const navigate = useNavigate();
  const [session, setSession] = useState<GpsSession>();
  const [gate, setGate] = useState<'checking' | 'ready' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let generation = 0;
    let timer: number | undefined;
    let verified: GpsSession | undefined;
    const check = async (rotate = false) => {
      const id = ++generation;
      window.clearTimeout(timer);
      const previous = verified;
      if (!previous || !sameMember(previous) || document.hidden) {
        setSession((prev) => (prev?.userId === getSignedInUserId() ? prev : undefined));
        setGate('checking');
      }
      if (document.hidden) return;
      try {
        if (rotate && previous && isCurrent(previous) && getRefreshToken()) {
          await reissueToken();
          if (generation !== id) return;
        }
        const next = await verifySession();
        if (generation !== id) return;
        verified = next;
        setSession(next);
        setGate('ready');
        const remaining = next.expiresAt - Date.now();
        const renew =
          !!getRefreshToken() && remaining > 5000 && (!rotate || next.token !== previous?.token);
        timer = window.setTimeout(
          () => check(renew),
          renew ? Math.max(1000, remaining - 60000) : remaining + 250
        );
      } catch {
        if (generation !== id) return;
        if (rotate && previous && isCurrent(previous)) {
          timer = window.setTimeout(() => check(), previous.expiresAt - Date.now() + 250);
        } else setGate('error');
      }
    };
    const visibility = () => {
      void check();
    };
    const onStorage = (event: StorageEvent) => {
      if (
        !event.key ||
        event.key === AUTH_STORAGE_KEYS.accessToken ||
        event.key === AUTH_STORAGE_KEYS.myId
      )
        check();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) check();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', visibility);
    check();
    return () => {
      ++generation;
      window.clearTimeout(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onShow);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [attempt]);

  function certificate(summary: RunSummary) {
    if (!session || !isCurrent(session)) return;
    const seconds = Math.round(summary.activeMs / 1000);
    navigate('/record', {
      state: {
        record: {
          gpsUserId: session.userId,
          title: 'GPS 러닝',
          date: format(summary.startedAt, 'yyyy-MM-dd'),
          minutes: Math.floor(seconds / 60),
          seconds: seconds % 60,
          distanceKm: Number((summary.distanceM / 1000).toFixed(2)),
          pace: paceSeconds(summary.activeMs, summary.distanceM),
        },
      },
    });
  }

  return (
    <>
      {gate !== 'ready' && (
        <div className="gps-shell gps-gate" role="status">
          {gate === 'error' ? (
            <>
              <p>회원 정보를 확인할 수 없어요. 네트워크 연결과 로그인 상태를 확인해 주세요.</p>
              <button className="gps-primary" onClick={() => setAttempt((n) => n + 1)}>
                다시 확인
              </button>
              <Link to="/tab/my-page">마이페이지로 돌아가기</Link>
            </>
          ) : (
            '회원 정보를 확인하고 있어요.'
          )}
        </div>
      )}
      {session && (
        <div hidden={gate !== 'ready'}>
          <GpsWorkspace
            key={session.owner}
            owner={session.owner}
            enabled={gate === 'ready'}
            authorized={() => sameMember(session)}
            onBack={() => navigate('/tab/my-page')}
            onCertificate={certificate}
          />
        </div>
      )}
    </>
  );
}
