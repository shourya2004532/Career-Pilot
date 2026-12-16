import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const sentence = (value: string): string => {
  const s = value.toLowerCase().replaceAll('_', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const formatDate = (v: string | Date, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) => new Intl.DateTimeFormat('en-IN', opts).format(new Date(v));
export const formatTime = (v: string | Date) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(v));
export const formatDateTime = (v: string | Date) => `${formatDate(v, { day: 'numeric', month: 'short' })}, ${formatTime(v)}`;

export function timeAgo(v: string | Date, now = Date.now()): string {
  const s = Math.round((now - new Date(v).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86_400);
  return days < 30 ? `${days} d ago` : formatDate(v);
}

export const rupees = (n: number | string, digits = 2) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(n));

export function salaryRange(min: number | null, max: number | null, currency: string | null): string | null {
  if (!min && !max) return null;
  if (currency === 'INR') {
    const lakh = (n: number) => `${Number((n / 100_000).toFixed(1))}`;
    return min && max ? `₹${lakh(min)}–${lakh(max)} lakh` : `₹${lakh((min ?? max)!)} lakh`;
  }
  const f = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  return `${currency ?? ''} ${[min, max].filter((n): n is number => n !== null).map(f).join('–')}`.trim();
}

/** datetime-local inputs work in local wall-clock time without a zone. */
export function toLocalInput(v: string | Date): string {
  const d = new Date(v);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const isWebUrl = (u: string | null | undefined): u is string => Boolean(u && /^https?:\/\//i.test(u));
