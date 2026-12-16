import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { Suspense } from 'react';
import { MemoryRouter } from 'react-router';
import { Toaster } from 'sonner';
import { vi } from 'vitest';
import { AppRoutes, createClient } from '@/app';

type Reply = { status?: number; body?: unknown } | ((body: unknown, url: string) => { status?: number; body?: unknown });
export interface Call { method: string; path: string; body: unknown }

/** Answers fetch from a table of "METHOD /path". Anything that is missing fails the test loudly. */
export function mockApi(routes: Record<string, Reply>): Call[] {
  const calls: Call[] = [];
  const table: Record<string, Reply> = {
    'GET /auth/me': { body: { id: 'u', email: 'me@example.com', timezone: 'Asia/Kolkata', createdAt: '2026-01-01', passwordChangedAt: '2026-01-01' } },
    'GET /notifications': { body: { items: [], unread: 0 } }, ...routes,
  };
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const path = url.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });
    const reply = table[`${method} ${path}`] ?? table[`${method} ${path.split('?')[0]}`];
    if (!reply) return Promise.reject(new Error(`Unexpected request: ${method} ${path}`));
    const r = typeof reply === 'function' ? reply(body, path) : reply;
    const status = r.status ?? 200;
    return Promise.resolve(new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status, headers: { 'content-type': 'application/json' } }));
  }));
  return calls;
}

export const renderApp = (path: string) => render(
  <QueryClientProvider client={createClient()}><MemoryRouter initialEntries={[path]}><Suspense><AppRoutes /></Suspense></MemoryRouter><Toaster /></QueryClientProvider>,
);
