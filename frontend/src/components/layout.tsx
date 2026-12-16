import { useQueryClient } from '@tanstack/react-query';
import { Bot, CalendarDays, FileText, Gauge, LayoutDashboard, LogOut, Mail, Menu, Search, Settings, SlidersHorizontal, User, X } from 'lucide-react';
import { Suspense, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '@/api/client';
import { useAction } from '@/api/hooks';
import { cn } from '@/lib/utils';
import { Notifications } from './notifications';
import { Loading } from './states';

const LINKS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard }, { to: '/jobs', label: 'Jobs', icon: Search }, { to: '/applications', label: 'Applications', icon: Gauge }, { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/email', label: 'Email', icon: Mail }, { to: '/resumes', label: 'Resumes', icon: FileText }, { to: '/profile', label: 'Profile', icon: User }, { to: '/preferences', label: 'Preferences', icon: SlidersHorizontal },
  { to: '/ai', label: 'AI activity', icon: Bot }, { to: '/settings', label: 'Settings', icon: Settings },
];

export function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const logout = useAction(() => api.post('/auth/logout'), { onDone: () => { client.clear(); void navigate('/login'); } });
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)]">
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">Skip to content</a>
      <header className="sticky top-0 z-30 flex flex-col bg-deep text-white lg:h-dvh">
        <div className="flex items-center justify-between px-4 py-2 lg:py-4">
          <span className="text-lg font-bold tracking-tight">CareerPilot</span>
          <div className="flex">
            <Notifications />
            <button type="button" className="grid size-10 place-items-center rounded-md hover:bg-white/10 lg:hidden" aria-expanded={open} aria-controls="nav" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        <nav id="nav" aria-label="Main" className={cn('flex-1 flex-col overflow-y-auto pb-3 lg:flex', open ? 'flex' : 'hidden')}>
          <ul className="flex-1">
            {LINKS.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <NavLink to={to} end={to === '/'} onClick={() => setOpen(false)} className={({ isActive }) => cn('flex min-h-10 items-center gap-3 border-l-[5px] px-4 text-white/80 hover:bg-white/10 hover:text-white', isActive ? 'border-buff bg-white/10 font-semibold text-white' : 'border-transparent')}>
                  <Icon className="size-4.5" aria-hidden />{label}
                </NavLink>
              </li>
            ))}
          </ul>
          <button type="button" className="flex min-h-10 items-center gap-3 border-l-[5px] border-transparent px-4 text-left text-white/80 hover:bg-white/10 hover:text-white" onClick={() => logout.mutate(undefined)}>
            <LogOut className="size-4.5" aria-hidden />Log out
          </button>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="min-w-0 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        <div className="mx-auto max-w-[78rem]"><Suspense key={location.pathname} fallback={<Loading />}><Outlet /></Suspense></div>
      </main>
    </div>
  );
}

export const PageHeader = ({ title, children, intro }: { title: string; intro?: string; children?: React.ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1>{title}</h1>
      {intro && <p className="mt-1 max-w-prose text-muted-foreground">{intro}</p>}
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </div>
);
