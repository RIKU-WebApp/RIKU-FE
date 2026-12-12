import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import NavBar from '@shared/ui/NavBar';
import { format } from 'date-fns';
import { isAxiosError } from 'axios';
import { AUTH_STORAGE_KEYS } from '@features/auth/constants';
import { getRefreshToken, getSignedInUserId, reissueToken } from '@features/auth/api/tokenAuth';
import { isCurrent, sameMember, verifySession, type GpsSession } from './session';
import { paceSeconds } from './metrics';
import GpsWorkspace from './GpsWorkspace';
import GpsCloud from './GpsCloud';
import type { RunSummary } from './storage';

export default function GpsPage() {
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const historyEntry = new URLSearchParams(search).get('view') === 'history';
  const measure = () => navigate('/record/gps', { replace: true, state });
  const leave = () => {
    if (typeof state?.fromTab === 'string' && state.fromTab.startsWith('/tab/')) navigate(-1);
    else navigate(historyEntry ? '/tab/my-page' : '/tab/main', { replace: true });
  };
  const [session, setSession] = useState<GpsSession>();
  const [gate, setGate] = useState<'checking' | 'ready' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);
  const [networkWarning, setNetworkWarning] = useState(false);

  useEffect(() => {
    let generation = 0;
    let timer: number | undefined;
    let expiry: number | undefined;
    let verified: GpsSession | undefined;
    let retryNetwork = false;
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
        retryNetwork = false;
        setNetworkWarning(false);
        setSession(next);
        setGate('ready');
        const remaining = next.expiresAt - Date.now();
        // A backgrounded refresh, stalled network or lock on another tab must
        // not leave a previous member's route visible beyond token expiry.
        window.clearTimeout(expiry);
        expiry = window.setTimeout(
          () => {
            if (verified === next && !isCurrent(next)) setGate('checking');
          },
          Math.max(1, remaining)
        );
        const renew =
          !!getRefreshToken() && remaining > 5000 && (!rotate || next.token !== previous?.token);
        timer = window.setTimeout(
          () => check(renew),
          renew ? Math.max(1000, remaining - 60000) : remaining + 250
        );
      } catch (error) {
        if (generation !== id) return;
        const cause = (error as { raw?: unknown } | null)?.raw;
        retryNetwork = isAxiosError(cause) && !cause.response;
        // Only a transport failure may use an unchanged, still-valid session
        // verified on this page. Never bypass a server rejection or a switch.
        if (retryNetwork && previous && isCurrent(previous)) {
          setNetworkWarning(true);
          setGate('ready');
          timer = window.setTimeout(
            () => check(true),
            Math.min(15000, previous.expiresAt - Date.now() + 250)
          );
        } else {
          window.clearTimeout(expiry);
          verified = undefined;
          setGate('error');
        }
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
    const onOnline = () => {
      if (retryNetwork) void check();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', visibility);
    check();
    return () => {
      ++generation;
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
      window.removeEventListener('online', onOnline);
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
      {gate === 'error' && <NavBar />}
      {session && (
        <div hidden={gate !== 'ready'}>
          {networkWarning && (
            <p className="gps-note" role="status">
              네트워크가 불안정해요. 로그인 만료 시 측정이 일시정지돼요.
            </p>
          )}
          <GpsWorkspace
            key={JSON.stringify([session.owner, historyEntry])}
            owner={session.owner}
            enabled={gate === 'ready'}
            sessionFailed={gate === 'error'}
            authorized={() => sameMember(session)}
            onBack={leave}
            fromHistory={historyEntry}
            onMeasure={historyEntry ? measure : undefined}
            renderTabs={(onMeasure) => <NavBar onMeasure={onMeasure} />}
            onCertificate={certificate}
            renderAccount={
              import.meta.env.VITE_GPS_SYNC === 'true'
                ? (run) => <GpsCloud key={run?.id ?? 'list'} session={session} run={run} />
                : undefined
            }
          />
        </div>
      )}
    </>
  );
}
