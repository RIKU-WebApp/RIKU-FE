import { SavedCertificates, CertificateImage } from '../features/improvements/SavedCertificates';
import RecordArchive from '../features/improvements/RecordArchive';
import AchievementsPage from '../features/improvements/AchievementsPage';
import { AdminOnly } from '../components/AdminPage/AdminMenu';
import FeedbackPage from '../features/improvements/FeedbackPage';
import AdminInbox from '../features/improvements/AdminInbox';
import AccountHelpPage from '../pages/AccountHelpPage';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { previewFeaturesEnabled } from '@/shared/config/features';
import SchedulePage from '../pages/SchedulePage';
import MyPage from '../pages/MyPage';
import FlashRunMake from '../components/FlashRun/FlashRunMake';
import FlashRunDetail from '../components/FlashRun/FlashRunDetail';
import LoginPage from '../pages/LoginPage';
import MainTabLayout from '@app/layouts/MainTabLayout';
import RankingPage from '@pages/RankingPage';

import NewMain from '../pages/NewMain';
import AdminPage from '../components/AdminPage/AdminPage';

import ProtectedRoute from '../components/ProtectedRoute';

import NewRegularRunMake from '../components/NewRegularRun/NewRegularRunMake';
import EventMake from '../components/NewEvent/EventMake';
import TrainingMake from '../components/NewTraining/TrainingMake';

import NewRegularRunDetail from '../components/NewRegularRun/NewRegularRunDetail';
import NewTrainingDetail from '../components/NewTraining/NewTrainingDetail';
import NewEventDetail from '../components/NewEvent/NewEventDetail';

import NewRegularRunEdit from '../components/NewRegularRun/NewRegularRunEdit';
import NewTrainingEdit from '../components/NewTraining/NewTrainingEdit';
import FlashRunEdit from '../components/FlashRun/FlashRunEdit';
import EventEdit from '../components/NewEvent/EventEdit';

import ProfileFixPage from '../pages/ProfileFixPage';
import ActivityDetailPage from '../pages/ActivityDetailPage';
import OnbordingPage from '@pages/OnboradingPage';
import RunList from '../components/common/RunList';

import RecordPage from '../components/RecordPage';
import CreateAccountPage from '@pages/CreateAccountPage';
import { CreateAccountProvider } from '@features/auth/context/CreateAccountProvider'; // 회원가입 페이지에 대한 Provider

import { lazy, Suspense, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { setTabHistory } from '@shared/utils/tabHistory';

const GpsPage = lazy(() => import('@features/gps/GpsPage'));

function RouteTracker() {
  const location = useLocation();

  useEffect(() => {
    const homeTabPrefixes = ['/flash', '/regular', '/training', '/event'];

    const isHomeRelevant = homeTabPrefixes.some((prefix) => location.pathname.includes(prefix));

    if (isHomeRelevant) {
      setTabHistory('home', location.pathname);
    }
  }, [location.pathname]);

  return null; // 화면에 아무것도 안 그림
}

function App() {
  return (
    <Router>
      <RouteTracker />
      <div className="max-w-full font-AppleSDGothicNeo overflow-y-auto has-[.gps-tracking]:overflow-visible">
        <Routes>
          <Route path="/" element={<OnbordingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/account-help" element={<AccountHelpPage />} />
          <Route
            path="/create-account"
            element={
              <CreateAccountProvider>
                <CreateAccountPage />
              </CreateAccountProvider>
            }
          />

          {/* ProtectedRoute 내부에 들어 있는 Route들은 로그인 안됐는데 url로 이동하지 못하도록 막아놓은 것임 (보안용) */}
          <Route element={<ProtectedRoute />}>
            <Route path="/activity-detail" element={<ActivityDetailPage />} />
            <Route path="/flash/:postId" element={<FlashRunDetail />} />
            <Route path="/regular/:postId" element={<NewRegularRunDetail />} />
            <Route path="/regular/manage/:postId" element={<NewRegularRunDetail />} />
            <Route path="/my-achievements" element={<AchievementsPage />} />
            <Route path="/feedback" element={previewFeaturesEnabled ? <FeedbackPage /> : <Navigate to="/tab/my-page" replace />} />
            <Route path="/training/:postId" element={<NewTrainingDetail />} />
            <Route path="/event/:postId" element={<NewEventDetail />} />
            {previewFeaturesEnabled && <Route path="/record/saved" element={<SavedCertificates />} />}
            {previewFeaturesEnabled && <Route path="/record/saved/:id" element={<CertificateImage />} />}
            <Route path="/record/archive" element={<RecordArchive />} />
            <Route path="/record/gps" element={
              <Suspense fallback={<p className="p-6">GPS 러닝을 준비하고 있어요.</p>}>
                <GpsPage />
              </Suspense>
            } />
            <Route path="/record" element={<RecordPage />} />

            <Route path="/admin" element={<AdminOnly />}>
              <Route index element={<Navigate to="members" replace />} />
              <Route path="members" element={<AdminPage />} />
              <Route path="feedback" element={<AdminInbox />} />
            </Route>

            <Route path="/make/flash" element={<FlashRunMake />} />
            <Route path="/make/regular" element={<NewRegularRunMake />} />
            <Route path="/make/event" element={<EventMake />} />
            <Route path="/make/training" element={<TrainingMake />} />

            {/* 러닝 탭은 측정 중 실수로 이동하지 않게 자체 하단 메뉴를 사용한다. */}
            <Route path="/tab" element={<MainTabLayout />}>
              <Route index element={<NewMain />} /> {/* /tab → 기본 탭 */}
              <Route path="main" element={<NewMain />} />
              <Route path="schedule-page" element={<SchedulePage />} />
              <Route path="ranking-page" element={<RankingPage />} />
              <Route path="my-page" element={<MyPage />} />
              <Route path=":runType" element={<RunList />} />
            </Route>
            <Route path="/regular/edit/:postId" element={<NewRegularRunEdit />} />
            <Route path="/training/edit/:postId" element={<NewTrainingEdit />} />
            <Route path="/flash/edit/:postId" element={<FlashRunEdit />} />
            <Route path="/event/edit/:postId" element={<EventEdit />} />
            <Route path="/profilefix-page" element={<ProfileFixPage />} />
            <Route path="/start" element={<OnbordingPage />} />
          </Route>
        </Routes>
      </div>
    </Router>
  );
}

export default App;
