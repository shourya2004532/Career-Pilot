import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Strip = ({ holder, children, className }: { holder: string; children: ReactNode; className?: string }) => (
  <div className={cn('strip', className)} style={{ '--holder': holder } as CSSProperties}>{children}</div>
);

export function Score({ value, label = 'match' }: { value: number | null | undefined; label?: string }) {
  return (
    <div className="strip-field flex w-19 shrink-0 flex-col items-center justify-center">
      <span className="figure text-2xl leading-none font-semibold">{value ?? '–'}</span>
      <span className="mt-0.5 text-xs text-muted-foreground">{value == null ? 'not scored' : label}</span>
    </div>
  );
}
