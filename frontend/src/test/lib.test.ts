import { describe, expect, it } from 'vitest';
import { move, startOfWeek, visibleDays } from '@/lib/calendar';
import { isWebUrl, rupees, salaryRange, sentence, timeAgo, toLocalInput } from '@/lib/utils';

describe('calendar', () => {
  it('shows full weeks from Monday', () => {
    const days = visibleDays(new Date(2026, 11, 16), 'month');
    expect(days.length % 7).toBe(0);
    expect(days[0]).toEqual(new Date(2026, 10, 30));
    expect(days.at(-1)).toEqual(new Date(2027, 0, 3));
    expect(visibleDays(new Date(2026, 11, 16), 'week')[0]).toEqual(new Date(2026, 11, 14));
    expect(startOfWeek(new Date(2026, 11, 20, 23)).getDate()).toBe(14);
  });
  it('does not skip a short month', () => expect(move(new Date(2026, 0, 31), 'month', 1)).toEqual(new Date(2026, 1, 1)));
});

describe('formatting', () => {
  it('writes salaries the way they are spoken in India', () => {
    expect(salaryRange(1500000, 2450000, 'INR')).toBe('₹15–24.5 lakh');
    expect(salaryRange(120000, 150000, 'USD')).toBe('USD 120K–150K');
    expect(salaryRange(null, null, 'INR')).toBeNull();
  });
  it('formats the rest', () => {
    expect(sentence('PENDING_REVIEW')).toBe('Pending review');
    expect(rupees(123456.5)).toBe('₹1,23,456.50');
    expect(timeAgo(new Date(Date.now() - 2 * 3_600_000))).toBe('2 h ago');
    expect(new Date(toLocalInput('2026-12-16T10:30:00Z')).toISOString()).toBe('2026-12-16T10:30:00.000Z');
  });
  it('accepts only web links', () => {
    expect(isWebUrl('https://x.com')).toBe(true);
    expect(isWebUrl('javascript:alert(1)')).toBe(false);
  });
});
