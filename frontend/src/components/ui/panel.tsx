import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A plain white area for forms and reading. Lists of jobs and applications use strips instead. */
export const Panel = ({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cn('rounded-lg bg-surface p-4 sm:p-5', className)}>
    {(title || action) && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {title && <h2>{title}</h2>}
        {action}
      </div>
    )}
    {children}
  </section>
);
