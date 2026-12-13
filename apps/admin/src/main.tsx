import { lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { BrandProvider } from './lib/brand';
const PaymentsOnlinePage = lazy(() => import('./pages/PaymentsOnline').then((m) => ({ default: m.PaymentsOnlinePage })));
const ChannelsPage = lazy(() => import('./pages/Channels').then((m) => ({ default: m.ChannelsPage })));
const LearningPage = lazy(() => import('./pages/Learning').then((m) => ({ default: m.LearningPage })));
const BrandingStudioPage = lazy(() => import('./pages/Branding').then((m) => ({ default: m.BrandingStudioPage })));
import { AuthProvider, isAdmin, useAuth } from './lib/auth';
import { ErrorBoundary, ToastProvider } from './components/ui';
import { Layout } from './components/Layout';
import { ChangePasswordPage, LoginPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { StudentDetailPage, StudentsPage } from './pages/Students';
import { ClassDetailPage, ClassesPage } from './pages/Classes';
import { ParentDetailPage, ParentsPage, StaffPage } from './pages/People';
import { GradesPage, ReportsPage } from './pages/Grades';
import { HomeworkPage } from './pages/Homework';
import { AttendancePage } from './pages/Attendance';
import { AnnouncementsPage, MessagesPage } from './pages/Comms';
import { FeesPage } from './pages/Fees';
import { AuditPage, SchoolsPage, SettingsPage } from './pages/Admin';
import { SecurityPage, SyncPage } from './pages/Security';
import { SmsSendersPage } from './pages/SmsSenders';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } } });

function Protected({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (!user) return <Navigate to="/connexion" replace />;
  if (user.mustChangePassword) return <Navigate to="/mot-de-passe" replace />;
  if (user.mfaSetupRequired && loc.pathname !== '/securite') return <Navigate to="/securite" replace />;
  if (admin && !isAdmin(user)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const ParentDetailRoute = () => <ParentDetailPage id={useParams().id!} />;

function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/connexion" element={user && !user.mustChangePassword ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/mot-de-passe" element={user ? <ChangePasswordPage /> : <Navigate to="/connexion" replace />} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<DashboardPage />} />
        <Route path="eleves" element={<StudentsPage />} />
        <Route path="eleves/:id" element={<StudentDetailPage />} />
        <Route path="classes" element={<ClassesPage />} />
        <Route path="classes/:id" element={<ClassDetailPage />} />
        <Route path="notes" element={<GradesPage />} />
        <Route path="resultats" element={<ReportsPage />} />
        <Route path="devoirs" element={<HomeworkPage />} />
        <Route path="appel" element={<AttendancePage />} />
        <Route path="annonces" element={<AnnouncementsPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="parents" element={<Protected admin><ParentsPage /></Protected>} />
        <Route path="parents/:id" element={<Protected admin><ParentDetailRoute /></Protected>} />
        <Route path="personnel" element={<Protected admin><StaffPage /></Protected>} />
        <Route path="frais" element={<Protected admin><FeesPage /></Protected>} />
        <Route path="paiement-en-ligne" element={<Protected admin><Suspense fallback={null}><PaymentsOnlinePage /></Suspense></Protected>} />
        <Route path="canaux" element={<Protected admin><Suspense fallback={null}><ChannelsPage /></Suspense></Protected>} />
        <Route path="espace-eleve" element={<Suspense fallback={null}><LearningPage /></Suspense>} />
        <Route path="audit" element={<Protected admin><AuditPage /></Protected>} />
        <Route path="parametres" element={<Protected admin><SettingsPage /></Protected>} />
        <Route path="personnalisation" element={<Protected admin><Suspense fallback={null}><BrandingStudioPage /></Suspense></Protected>} />
        <Route path="etablissements" element={<SchoolsPage />} />
        <Route path="expediteurs-sms" element={<SmsSendersPage />} />
        <Route path="securite" element={<SecurityPage />} />
        <Route path="synchronisation" element={<Protected admin><SyncPage /></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrandProvider>
          <ToastProvider>
            <BrowserRouter><ErrorBoundary><App /></ErrorBoundary></BrowserRouter>
          </ToastProvider>
        </BrandProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
