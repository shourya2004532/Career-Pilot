import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { Toaster } from 'sonner';
import { ApiError, setSignedOutHandler } from './api/client';
import { useGet } from './api/hooks';
import type { User } from './api/types';
import { Layout } from './components/layout';
import { Query } from './components/states';
import { LoginPage } from './pages/login';

const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const DashboardPage = page(() => import('./pages/dashboard'), 'DashboardPage');
const ProfilePage = page(() => import('./pages/profile'), 'ProfilePage');
const ResumesPage = page(() => import('./pages/resumes'), 'ResumesPage');
const PreferencesPage = page(() => import('./pages/preferences'), 'PreferencesPage');
const JobsPage = page(() => import('./pages/jobs'), 'JobsPage');
const ApplicationsPage = page(() => import('./pages/applications'), 'ApplicationsPage');
const ApplicationPage = page(() => import('./pages/application'), 'ApplicationPage');
const CalendarPage = page(() => import('./pages/calendar'), 'CalendarPage');
const EmailPage = page(() => import('./pages/email'), 'EmailPage');
const AiPage = page(() => import('./pages/ai'), 'AiPage');
const SettingsPage = page(() => import('./pages/settings'), 'SettingsPage');

export const createClient = () => new QueryClient({
  queryCache: new QueryCache(), mutationCache: new MutationCache(),
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } },
});

/** Checks the session with the server. Nothing about the login is stored in the browser's script-readable storage. */
function RequireLogin() {
  const me = useGet<User>('/auth/me');
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    setSignedOutHandler(() => void navigate('/login', { replace: true, state: { from: window.location.pathname + window.location.search } }));
    return () => setSignedOutHandler(() => undefined);
  }, [navigate]);
  if (me.error instanceof ApiError && me.error.status === 401) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return me.data ? <Outlet /> : <div className="mx-auto max-w-xl p-8"><Query query={me}>{() => null}</Query></div>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireLogin />}>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="resumes" element={<ResumesPage />} />
          <Route path="preferences" element={<PreferencesPage />} />
          <Route path="jobs" element={<JobsPage />} />
          <Route path="applications" element={<ApplicationsPage />} />
          <Route path="applications/:id" element={<ApplicationPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="email" element={<EmailPage />} />
          <Route path="ai" element={<AiPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}

const client = createClient();
export const App = () => (
  <QueryClientProvider client={client}>
    <BrowserRouter><Suspense><AppRoutes /></Suspense></BrowserRouter>
    <Toaster position="bottom-right" richColors closeButton toastOptions={{ style: { fontFamily: 'var(--font-sans)' } }} />
  </QueryClientProvider>
);
