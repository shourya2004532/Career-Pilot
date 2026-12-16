import { Switch as S } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const Switch = ({ className, ...p }: ComponentProps<typeof S.Root>) => (
  <S.Root className={cn('relative h-6 w-11 shrink-0 rounded-full bg-input transition-colors disabled:opacity-60 data-[state=checked]:bg-primary', className)} {...p}>
    <S.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white transition-transform data-[state=checked]:translate-x-5.5" />
  </S.Root>
);
