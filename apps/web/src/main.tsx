import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource-variable/inter';
import './index.css';
import { BrandProvider } from './lib/brand';
import { AuthProvider, useAuth } from './lib/auth';
import { ChildrenProvider } from './lib/children';
import { ErrorBoundary, ToastProvider } from './components/ui';
import { Layout } from './components/Layout';
import { HomePage } from './pages/Home';
import { AttendancePage, FeesPage, GradesPage, HomeworkPage, TimetablePage } from './pages/Child';
import { StudentAccount, StudentAttempt, StudentCourse, StudentCourses, StudentGrades, StudentHome, StudentLayout, StudentQuiz, StudentQuizzes, StudentSchedule, StudentSelfAssessment } from './pages/Student';
import { AnnouncementsPage, ChangePasswordPage, LoginPage, MessagesPage, NotificationsPage, ProfilePage } from './pages/Account';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: true } } });

function Protected({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/connexion" replace />;
  if (user.mustChangePassword) return <ChangePasswordPage forced />;
  return user.role === 'STUDENT' ? <>{children}</> : <ChildrenProvider>{children}</ChildrenProvider>;
}

function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/connexion" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      {user?.role === 'STUDENT' ? (
        <Route element={<Protected><StudentLayout /></Protected>}>
          <Route index element={<StudentHome />} />
          <Route path="cours" element={<StudentCourses />} />
          <Route path="cours/:id" element={<StudentCourse />} />
          <Route path="exercices" element={<StudentQuizzes />} />
          <Route path="exercices/resultat/:id" element={<StudentAttempt />} />
          <Route path="exercices/:id" element={<StudentQuiz />} />
          <Route path="progression" element={<StudentSelfAssessment />} />
          <Route path="notes" element={<StudentGrades />} />
          <Route path="emploi-du-temps" element={<StudentSchedule />} />
          <Route path="compte" element={<StudentAccount />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      ) : (
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<HomePage />} />
        <Route path="notes" element={<GradesPage />} />
        <Route path="devoirs" element={<HomeworkPage />} />
        <Route path="emploi-du-temps" element={<TimetablePage />} />
        <Route path="absences" element={<AttendancePage />} />
        <Route path="frais" element={<FeesPage />} />
        <Route path="annonces" element={<AnnouncementsPage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="profil" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      )}
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrandProvider>
        <AuthProvider>
          <ToastProvider>
            <BrowserRouter><ErrorBoundary><App /></ErrorBoundary></BrowserRouter>
          </ToastProvider>
        </AuthProvider>
      </BrandProvider>
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
