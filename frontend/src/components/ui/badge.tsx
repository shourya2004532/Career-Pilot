import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const tones = {
  neutral: 'bg-muted text-foreground', info: 'bg-info-soft text-primary', good: 'bg-success-soft text-success', warn: 'bg-buff text-buff-foreground', bad: 'bg-destructive-soft text-destructive',
};
export type Tone = keyof typeof tones;
export const Badge = ({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) => (
  <span className={cn('inline-flex items-center gap-1 rounded-sm px-2 py-0.5 font-strip text-sm leading-5 font-medium whitespace-nowrap', tones[tone], className)}>{children}</span>
);
