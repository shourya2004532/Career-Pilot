import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const base = 'w-full rounded-md border border-input bg-surface px-3 text-foreground placeholder:text-muted-foreground disabled:opacity-60 aria-invalid:border-destructive aria-invalid:border-2';

export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn(base, 'h-10', className)} {...props} />;
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => <textarea className={cn(base, 'min-h-24 py-2', className)} {...props} />;
/** The browser's own select: it works with every keyboard, screen reader and phone. */
export const Select = ({ className, ...props }: ComponentProps<'select'>) => <select className={cn(base, 'h-10', className)} {...props} />;
