import type { UseQueryResult } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { errorText } from '@/api/hooks';
import { Button } from './ui/button';

export const Loading = ({ rows = 3 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="space-y-2">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="strip h-16 animate-pulse opacity-60" />)}
  </div>
);

export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="rounded-lg border border-dashed border-input px-5 py-8">
    <p className="font-semibold">{title}</p>
    {children && <div className="mt-1 max-w-prose text-muted-foreground">{children}</div>}
    {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
  </div>
);

const tones = { warn: 'bg-buff text-buff-foreground', bad: 'bg-destructive-soft text-destructive', info: 'bg-info-soft text-foreground', good: 'bg-success-soft text-success' };
export const Note = ({ tone = 'info', title, children, action }: { tone?: keyof typeof tones; title?: string; children?: ReactNode; action?: ReactNode }) => (
  <div className={`flex flex-wrap items-center justify-between gap-3 rounded-md px-4 py-3 ${tones[tone]}`}>
    <div className="min-w-0">
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className="max-w-prose">{children}</div>}
    </div>
    {action}
  </div>
);

/** Every page shows its data through this, so loading and failure always look the same. */
export function Query<T>({ query, rows, children }: { query: UseQueryResult<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isError) {
    return (
      <div role="alert" className="rounded-md bg-destructive-soft px-4 py-4 text-destructive">
        <p className="flex items-center gap-2 font-semibold"><TriangleAlert className="size-4" aria-hidden />This could not be loaded</p>
        <p className="mt-1">{errorText(query.error)}</p>
        <Button variant="outline" size="sm" className="mt-3 text-foreground" onClick={() => void query.refetch()}>Try again</Button>
      </div>
    );
  }
  return <Loading rows={rows} />;
}
