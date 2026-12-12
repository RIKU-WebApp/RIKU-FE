import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  History,
  LoaderCircle,
  Pause,
  Play,
  Satellite,
  Square,
  Trash2,
  FileImage,
  Route,
  Navigation,
} from 'lucide-react';
import { format } from 'date-fns';
import { kmSplits, paceSeconds, recentPaceSeconds } from './metrics';
import { Recorder } from './recorder';
import { installed, NativeRecorder, recoverSegment } from './native';
import type { SavedRun } from './storage';
import RouteMap from './RouteMap';
import LocationGuide from './LocationGuide';
import { deleteRun, listRuns, loadRun, removeRoute, type RunSummary } from './storage';
import './gps.css';

interface Props {
  owner: string;
  enabled: boolean;
  sessionFailed?: boolean;
  authorized: () => boolean;
  onBack?: () => void;
  fromHistory?: boolean;
  onMeasure?: () => void;
  renderTabs?: (onMeasure: () => void) => ReactNode;
  onCertificate?: (summary: RunSummary) => void;
  renderAccount?: (run?: SavedRun) => ReactNode;
}

const phaseLabel = {
  idle: '시작 전',
  waiting: '위치 확인 중',
  running: '측정 중',
  paused: '일시정지',
  finished: '저장 완료',
};

function clock(seconds: number | null) {
  if (seconds === null) return '--:--';
  const hours = Math.floor(seconds / 3600);
  const pad = (v: number) => String(v).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}

const km = (metres: number) => (metres / 1000).toFixed(2);

export default function GpsWorkspace({
  owner,
  authorized,
  enabled,
  sessionFailed,
  onBack,
  fromHistory,
  onMeasure,
  renderTabs,
  onCertificate,
  renderAccount,
}: Props) {
  const [current, setCurrent] = useState<Recorder>();
  const [history, setHistory] = useState<RunSummary[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [, redraw] = useState(0);
  const auth = useRef(authorized);
  const sequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    auth.current = authorized;
  }, [authorized]);

  // Browser tracking pauses on exit. The installed app only reads its existing
  // native journal on return and never starts a new session automatically.
  useEffect(() => {
    if (!current) return;
    if (current instanceof NativeRecorder) {
      const refresh = () => current.refresh();
      document.addEventListener('visibilitychange', refresh);
      window.addEventListener('pageshow', refresh);
      return () => {
        document.removeEventListener('visibilitychange', refresh);
        window.removeEventListener('pageshow', refresh);
        // React unmount is navigation or a member change, not a screen lock.
        current.pause();
      };
    }
    const pause = () =>
      current.pause(
        current.run.points.length
          ? '화면을 벗어나 일시정지했어요. 재개 전까지의 이동은 기록되지 않아요.'
          : '화면을 벗어나 위치 확인을 중단했어요. 러닝 시작을 다시 눌러 주세요.'
      );
    const onVisibility = () => {
      if (document.hidden) pause();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (current.saveError || current.saving) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', pause);
    window.addEventListener('pagehide', pause);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', pause);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('beforeunload', beforeUnload);
      current.pause();
    };
  }, [current]);

  useEffect(() => {
    if (sessionFailed || (!enabled && !installed))
      current?.pause('로그인 상태를 확인하려고 일시정지했어요. 재개를 눌러 주세요.');
    if (enabled && current instanceof NativeRecorder) current.refresh();
  }, [enabled, current, sessionFailed]);

  const open = useCallback(
    async (view: 'home' | 'list' | 'detail', id?: string) => {
      const ticket = ++sequence.current;
      setBusy(true);
      setError('');
      try {
        const pending = view === 'home' && Recorder.pending(owner);
        const segment =
          installed && !pending && view !== 'detail' ? await recoverSegment(owner) : undefined;
        const summaries = view === 'detail' || pending || segment ? [] : await listRuns(owner);
        const selected = id ?? summaries.find((item) => !item.finished)?.id;
        const saved =
          pending ||
          segment?.saved ||
          (selected && view !== 'list' ? await loadRun(owner, selected) : undefined);
        if (!mounted.current || ticket !== sequence.current) return;
        if (saved === null) throw new Error('missing');
        const listing = view === 'list' && !segment;
        setHistory(listing ? summaries : undefined);
        const Controller = installed ? NativeRecorder : Recorder;
        const next = listing
          ? undefined
          : new Controller(
              owner,
              () => auth.current(),
              () => {
                if (mounted.current) redraw((n) => n + 1);
              },
              saved
            );
        setCurrent(next);
        if (segment && next instanceof NativeRecorder) next.restore(segment.first);
      } catch {
        if (ticket === sequence.current) {
          setError(
            installed
              ? '기기 기록을 불러오지 못했어요. 저장 공간과 앱 버전을 확인해 주세요.'
              : '기록을 불러오지 못했어요. 브라우저의 사이트 데이터 저장 설정을 확인해 주세요.'
          );
        }
      } finally {
        if (ticket === sequence.current) setBusy(false);
      }
    },
    [owner]
  );

  useEffect(() => {
    mounted.current = true;
    void open(fromHistory ? 'list' : 'home');
    return () => {
      mounted.current = false;
    };
  }, [open, fromHistory]);

  function showMeasure() {
    if (onMeasure) onMeasure();
    else if (history || !current || current.phase === 'finished') void open('home');
  }

  async function erase(routeOnly: boolean) {
    if (!current || current.tracking || current.saving || busy || !authorized()) return;
    const { run } = current;
    if (
      !window.confirm(
        routeOnly
          ? '경로와 구간별 페이스를 삭제할까요? 거리, 시간, 평균 페이스는 남아요.'
          : '이 러닝 기록을 기기에서 삭제할까요? 복구할 수 없어요.'
      )
    )
      return;
    if (!authorized()) return;
    setBusy(true);
    setError('');
    try {
      if (routeOnly) await removeRoute(owner, run);
      else if (run.revision) await deleteRun(owner, run);
      current.discardPending();
      setCurrent(undefined);
      await open(
        routeOnly ? 'detail' : fromHistory ? 'list' : 'home',
        routeOnly ? run.id : undefined
      );
    } catch {
      setBusy(false);
      setError('삭제하지 못했어요. 다른 탭에서 변경됐는지 목록을 다시 확인해 주세요.');
    }
  }

  const phase = current?.phase;
  const blocked = busy || current?.saving || !!current?.saveError;
  const isDetail = phase === 'finished';
  const canLeave = !current?.tracking && !blocked;
  return (
    <main
      className={renderTabs && !current?.tracking ? 'gps-shell gps-with-tabs' : 'gps-shell'}
      lang="ko"
    >
      {!onBack && (
        <div className="gps-preview">
          {installed
            ? 'RIKU DEV / 개인 기기용 GPS 시험판입니다. 기록은 이 앱에만 저장돼요.'
            : 'RIKU DEV / 개인 휴대폰에서만 테스트하세요. 이 브라우저를 함께 쓰면 기록도 공유돼요.'}
        </div>
      )}
      <header className="gps-nav">
        {history || isDetail || onBack ? (
          <button
            aria-label="뒤로가기"
            disabled={!canLeave}
            onClick={() =>
              isDetail ? open('list') : history && !fromHistory ? open('home') : onBack?.()
            }
          >
            <ArrowLeft />
          </button>
        ) : (
          <Navigation size={22} />
        )}
        <h1>{history ? '내 기록' : 'GPS 러닝'}</h1>
        {!history && (
          <button onClick={() => open('list')} disabled={!canLeave}>
            <History size={17} />내 기록
          </button>
        )}
      </header>
      {error && (
        <div role="alert" className="gps-warning">
          {error}
          <button disabled={!canLeave} onClick={() => open(fromHistory ? 'list' : 'home')}>
            다시 불러오기
          </button>
        </div>
      )}
      {busy && (
        <p role="status" className="gps-note">
          기록을 확인하고 있어요.
        </p>
      )}
      {history && (
        <section className="gps-list">
          {!history.length && (
            <p className="gps-note">
              {installed ? '이 앱에 저장한 러닝이 없어요.' : '이 브라우저에 저장한 러닝이 없어요.'}
            </p>
          )}
          {history.map((row) => (
            <button
              key={row.id}
              data-testid="gps-history-item"
              disabled={busy}
              onClick={() => (!row.finished && onMeasure ? onMeasure() : open('detail', row.id))}
            >
              <span>
                {format(row.startedAt, 'yyyy.MM.dd HH:mm')} {!row.finished && ' / 이어 달리기'}
                <strong>{km(row.distanceM)} km</strong>
              </span>
              <span>
                {clock(Math.round(row.activeMs / 1000))}
                <br />
                {clock(paceSeconds(row.activeMs, row.distanceM))} /km
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
          <button className="gps-primary" disabled={busy} onClick={showMeasure}>
            측정 화면으로
          </button>
        </section>
      )}
      {current && (
        <Dashboard
          recorder={current}
          busy={busy}
          enabled={enabled}
          onReset={onMeasure ?? (() => open('home'))}
          onErase={erase}
          onCertificate={onCertificate}
        />
      )}
      {enabled && (history || isDetail) && renderAccount?.(isDetail ? current?.run : undefined)}
      {!installed &&
        !history &&
        current?.phase === 'idle' &&
        import.meta.env.VITE_GPS_INSTALL === 'true' && (
          <a
            className="gps-install"
            href="https://riku-webapp.github.io/RIKU-DEV/install/"
            target="_blank"
            rel="noopener noreferrer"
          >
            화면을 잠그고 달리려면 <strong>GPS 시험 앱 설치하기</strong>
          </a>
        )}
      <footer>
        {installed
          ? '앱을 지우면 기기에 저장한 러닝도 삭제돼요.'
          : '사이트 데이터를 지우면 브라우저에 저장한 러닝도 삭제돼요.'}
        {renderAccount
          ? ' 계정에 따로 저장한 기록은 계정 기록에서 삭제하세요.'
          : ' 공용 기기에서는 사용 후 기록을 지워 주세요.'}
      </footer>
      {canLeave && renderTabs?.(showMeasure)}
    </main>
  );
}

interface DashboardProps {
  recorder: Recorder;
  busy: boolean;
  enabled: boolean;
  onReset: () => void;
  onErase: (routeOnly: boolean) => void;
  onCertificate: Props['onCertificate'];
}

function Dashboard({
  recorder: r,
  busy,
  enabled,
  onReset,
  onErase,
  onCertificate,
}: DashboardProps) {
  const { phase, metrics, run, tracking, saveError, saving } = r;
  const paused = phase === 'paused';
  const complete = phase === 'finished';
  const { activeMs, distanceM } = complete ? run : metrics;
  const avg = paceSeconds(activeMs, distanceM);
  const recent =
    phase === 'running' && !r.signalLost && metrics.quality === 'ok'
      ? recentPaceSeconds(metrics)
      : null;
  const accuracy = metrics.received?.fix.accuracy;
  const count = metrics.points.length;
  const splits = paused || complete ? kmSplits(metrics.points) : [];
  const locked = busy || saving || !!saveError || !enabled;
  const waiting = phase === 'waiting';
  const live = phase === 'running';
  return (
    <>
      <section className="gps-dial">
        <div className="gps-status" role="status">
          <span>
            <i className={live && !r.signalLost ? 'is-live' : ''} />
            {r.signalLost ? '신호 대기 중' : phaseLabel[phase]}
          </span>
          {tracking ? (
            <span>
              <Satellite size={15} />
              {!r.signalLost && accuracy && Number.isFinite(accuracy)
                ? '±' + Math.round(accuracy) + ' m'
                : 'GPS'}
            </span>
          ) : count || complete ? (
            <span>{format(run.startedAt, 'MM.dd HH:mm')}</span>
          ) : (
            <span>RIKU RUN</span>
          )}
        </div>
        <div className="gps-km">
          <strong data-testid="gps-distance">{km(distanceM)}</strong> km
        </div>
        <dl className="gps-stats">
          <div>
            <dt>경과 시간</dt>
            <dd>{clock(Math.round(r.elapsedMs / 1000))}</dd>
          </div>
          <div>
            <dt>측정 시간</dt>
            <dd data-testid="gps-active">{clock(Math.round(activeMs / 1000))}</dd>
          </div>
          <div>
            <dt>평균 페이스 /km</dt>
            <dd data-testid="gps-pace">{clock(avg)}</dd>
          </div>
          <div>
            <dt>최근 30초 /km</dt>
            <dd>{clock(recent)}</dd>
          </div>
        </dl>
      </section>

      {count && enabled ? (
        <RouteMap key={run.id} points={metrics.points} count={count} live={live} />
      ) : (
        <div className="gps-intro">
          {waiting ? <LoaderCircle className="animate-spin" size={28} /> : <Route size={30} />}
          {complete ? (
            <strong>경로를 삭제한 기록이에요.</strong>
          ) : waiting ? (
            <div>
              <strong>정확한 위치를 찾고 있어요.</strong>
              <p>위치 요청이 뜨면 허용해 주세요. 측정 중으로 바뀌면 출발하세요.</p>
            </div>
          ) : installed ? (
            <div>
              <strong>잠금 중에도 위치를 기록해요</strong>
              <p>러닝 시작을 누르고 정확한 위치를 허용하세요. 측정 중이 뜨면 출발하세요.</p>
            </div>
          ) : (
            <LocationGuide />
          )}
        </div>
      )}

      {saveError && (
        <div role="alert" className="gps-warning">
          {saveError}
          {r.conflict ? (
            <button onClick={onReset}>다시 불러오기</button>
          ) : (
            <button onClick={() => r.retry()}>저장 재시도</button>
          )}
        </div>
      )}
      {!complete && (
        <>
          <div className="gps-note" role="status">
            {r.notice && <strong>{r.notice}</strong>}
            {r.signalLost
              ? '신호가 끊긴 시간과 거리는 페이스 계산에서 제외해요.'
              : paused
                ? '재개하면 새 위치부터 기록해요.'
                : installed
                  ? '강제 종료나 권한 해제 시 측정이 끊길 수 있어요. 러닝 후에는 반드시 측정을 종료하세요.'
                  : '이 화면을 켜 두세요. 잠금이나 앱 전환 시 일시정지돼요.'}
            {tracking && installed && (
              <p>
                {saving ? '기기 기록을 정리하고 있어요.' : '측정 중에는 화면을 잠가도 기록해요.'}
              </p>
            )}
            {tracking && !installed && (
              <p>
                {r.keepingAwake
                  ? '화면 켜짐 유지 중'
                  : '자동 잠금을 막지 못할 수 있어요. 절전 설정을 확인해 주세요.'}
              </p>
            )}
          </div>
          {!saveError && (
            <div className={tracking ? 'gps-actions gps-tracking' : 'gps-actions'}>
              {tracking ? (
                <button
                  className="gps-primary"
                  disabled={installed && saving}
                  onClick={() => r.pause()}
                >
                  {waiting ? <Square size={17} /> : <Pause size={19} fill="currentColor" />}
                  {waiting ? '취소' : '일시정지'}
                </button>
              ) : (
                <button className="gps-primary" disabled={locked} onClick={() => r.start()}>
                  <Play size={19} fill="currentColor" />
                  {paused ? '재개' : '러닝 시작'}
                </button>
              )}
              {paused && (
                <button
                  className="gps-secondary"
                  disabled={locked}
                  onClick={() => {
                    if (window.confirm('러닝을 종료하고 이 기기에 저장할까요?')) r.finish();
                  }}
                >
                  종료하고 저장
                </button>
              )}
            </div>
          )}
        </>
      )}
      {complete && (
        <div className="gps-actions">
          <button className="gps-primary" disabled={locked} onClick={onReset}>
            <Play size={18} />새 러닝
          </button>
          {onCertificate && avg !== null && (
            <button className="gps-secondary" disabled={locked} onClick={() => onCertificate(run)}>
              <FileImage size={18} />
              기록증 만들기
            </button>
          )}
        </div>
      )}
      {saving && !tracking && (
        <p role="status" className="gps-note">
          기기에 저장하는 중이에요.
        </p>
      )}
      {splits.length > 0 && (
        <section className="gps-splits">
          <h2>1 km 구간 페이스</h2>
          {splits.map((s, i) => (
            <div key={i}>
              <span>{i + 1} km</span>
              <strong>{clock(s)} /km</strong>
            </div>
          ))}
        </section>
      )}
      {(paused || complete) && !r.conflict && (
        <div className="gps-erase">
          {complete && count > 0 && (
            <button disabled={locked} onClick={() => onErase(true)}>
              경로만 삭제
            </button>
          )}
          <button disabled={busy || saving} onClick={() => onErase(false)}>
            <Trash2 size={15} />
            기록 삭제
          </button>
        </div>
      )}
      {!complete && !tracking && installed && (
        <details className="gps-info">
          <summary>위치 권한과 화면 잠금 안내</summary>
          <p>
            휴대폰 설정에서 RIKU DEV의 위치 접근과 정확한 위치를 켜 주세요. 알림을 허용하면
            Android에서 측정 상태를 확인할 수 있어요.
          </p>
          <p>
            기기에서 위치를 수집하고 앱에 돌아오면 거리와 페이스를 계산해요. 절전 설정이나 앱 강제
            종료로 신호가 끊긴 구간은 복구할 수 없어요.
          </p>
        </details>
      )}
      {!complete && !tracking && !installed && (
        <details className="gps-info">
          <summary>위치 권한 창이 뜨지 않나요?</summary>
          <p>
            이미 허용한 경우에는 바로 위치를 찾아요. 차단했거나 휴대폰의 위치 서비스가 꺼져 있으면
            요청 창이 뜨지 않을 수 있어요.
          </p>
          <p>
            iPhone에서는 설정의 개인정보 보호 및 보안에서 위치 서비스를 켜고 Safari의 위치 접근과
            정확한 위치를 확인하세요.
          </p>
          <p>
            Android에서는 휴대폰 설정에서 Chrome의 위치 권한을 허용하고 Chrome 설정의 사이트
            설정에서 위치 차단을 해제하세요.
          </p>
          <p>
            메신저 안에서 열었다면 주소를 Safari나 Chrome에서 다시 여세요. 탁 트인 곳에서 러닝 시작
            또는 재개를 눌러 주세요.
          </p>
        </details>
      )}
      <details className="gps-info">
        <summary>측정 기준과 보관 방법</summary>
        <p>
          경과 시간은 일시정지를 뺀 시간이에요. 측정 시간은 같은 구간에서 신뢰할 수 있는 두 위치
          사이의 시간이에요. 페이스는 측정 시간과 이동 거리로 계산하고 10 m부터 표시해요.
        </p>
        <p>
          정확도 반경이 35 m를 넘거나 갑자기 튄 위치는 제외해요. 신호가 15초 넘게 끊기거나 정확도가
          낮아진 뒤 마지막 유효 위치에서 5초 넘게 지나면 새 구간으로 이어서 측정해요.
        </p>
        <p>
          좌표와 시간은 직접 삭제하거나 앱 또는 브라우저 데이터를 지울 때까지 기기에 남아요. 기본
          경로 화면은 위치를 외부에 전송하지 않아요. 공식 출석이나 순위에 반영되지 않아요.
        </p>
      </details>
    </>
  );
}
