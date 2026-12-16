import { zonedTime } from '../common/time.js';

export interface InterviewTime {
  startsAt: Date; endsAt: Date;
  /** Null when the time is certain. Otherwise the reason to ask the user. */
  confirmReason: string | null;
}

const ZONES: Record<string, string> = {
  ist: 'Asia/Kolkata', gmt: 'UTC', utc: 'UTC', bst: 'Europe/London', cet: 'Europe/Paris', cest: 'Europe/Paris', est: 'America/New_York', edt: 'America/New_York', et: 'America/New_York',
  cst: 'America/Chicago', cdt: 'America/Chicago', ct: 'America/Chicago', mst: 'America/Denver', mdt: 'America/Denver', pst: 'America/Los_Angeles', pdt: 'America/Los_Angeles', pt: 'America/Los_Angeles', sgt: 'Asia/Singapore', aest: 'Australia/Sydney',
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const HOUR = 3_600_000;

/** Reads the first event of an attached invitation. This is the most reliable source, so it needs no confirmation. */
export function parseIcs(ics: string, fallbackZone: string): (InterviewTime & { title: string | null; location: string | null }) | null {
  const text = ics.replace(/\r?\n[ \t]/g, '');
  const event = /BEGIN:VEVENT([\s\S]*?)END:VEVENT/.exec(text)?.[1];
  if (!event || /^METHOD:CANCEL/m.test(text) || /^STATUS:CANCELLED/m.test(event)) return null;
  const read = (name: string): { at: Date; sure: boolean } | null => {
    const m = new RegExp(`^${name}((?:;[^:\\r\\n]*)?):(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})\\d{2}(Z?)`, 'm').exec(event);
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(2, 7).map(Number) as [number, number, number, number, number];
    if (m[7]) return { at: new Date(Date.UTC(y, mo - 1, d, h, mi)), sure: true };
    const zone = /TZID="?([^;":]+)/.exec(m[1])?.[1]?.replace('India Standard Time', 'Asia/Kolkata').replace('Asia/Calcutta', 'Asia/Kolkata');
    try {
      if (zone) return { at: zonedTime(zone, y, mo, d, h, mi), sure: true };
    } catch {
      // A Windows zone name that Intl does not know.
    }
    return { at: zonedTime(fallbackZone, y, mo, d, h, mi), sure: false };
  };
  const start = read('DTSTART');
  if (!start) return null;
  const end = read('DTEND')?.at;
  const value = (name: string) => new RegExp(`^${name}(?:;[^:]*)?:(.+)$`, 'm').exec(event)?.[1]?.replace(/\\([,;nN])/g, (_, c: string) => (c.toLowerCase() === 'n' ? ' ' : c)).trim().slice(0, 300) ?? null;
  return {
    startsAt: start.at, endsAt: end && end > start.at ? end : new Date(start.at.getTime() + HOUR), title: value('SUMMARY'), location: value('LOCATION'),
    confirmReason: start.sure ? null : 'The invitation does not say which time zone it uses.',
  };
}

const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?`;
const ZONE = String.raw`(?:\s*\(?\s*(${Object.keys(ZONES).join('|')})\b)?`;

/** Finds one date and time in text. Says why when anything had to be assumed. */
export function parseInterviewText(text: string, receivedAt: Date, userZone: string): InterviewTime | null {
  const dates: { y: number | null; m: number; d: number; end: number; unsure: string | null }[] = [];
  const add = (y: string | undefined, month: number, d: string, end: number, unsure: string | null = null) => {
    const day = Number(d);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) dates.push({ y: y ? Number(y) : null, m: month, d: day, end, unsure });
  };
  for (const m of text.matchAll(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH}\.?,?\s*(20\d{2})?`, 'gi'))) add(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1], m.index + m[0].length);
  for (const m of text.matchAll(new RegExp(String.raw`\b${MONTH}\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?\s*(20\d{2})?`, 'gi'))) add(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2], m.index + m[0].length);
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) add(m[1], Number(m[2]), m[3], m.index + m[0].length);
  for (const m of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b/g)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (b > 12) add(m[3], a, m[2], m.index + m[0].length);
    else add(m[3], b, m[1], m.index + m[0].length, a <= 12 && a !== b ? 'The date can be read as day/month or month/day.' : null);
  }
  if (!dates.length) return null;

  const found = dates.flatMap((date) => {
    const near = text.slice(date.end, date.end + 90);
    const time = [...near.matchAll(new RegExp(String.raw`(?<![\d/:-])${TIME}(?:\s*(?:-|–|to)\s*${TIME})?${ZONE}`, 'gi'))].find((t) => t[2] || t[3] || t[6]);
    if (!time) return [];
    const pm = (h: number, mark: string | undefined) => (mark ? (h % 12) + (/^p/i.test(mark) ? 12 : 0) : h);
    const hour = pm(Number(time[1]), time[3] ?? (time[6] && Number(time[1]) <= Number(time[4]) ? time[6] : undefined));
    if (hour > 23 || Number(time[2] ?? 0) > 59) return [];
    const zone = time[7] ? ZONES[time[7].toLowerCase()] : undefined;
    const reasons = [date.unsure, zone ? null : 'The email does not name a time zone, so yours was assumed.', !time[3] && !time[6] && hour >= 1 && hour <= 7 ? 'The email does not say whether the time is am or pm.' : null];
    let year = date.y;
    if (year === null) {
      year = receivedAt.getUTCFullYear();
      if (zonedTime(zone ?? userZone, year, date.m, date.d, 23, 59) < receivedAt) year += 1;
      reasons.push('The email does not state the year.');
    }
    const startsAt = zonedTime(zone ?? userZone, year, date.m, date.d, hour, Number(time[2] ?? 0));
    let endsAt = new Date(startsAt.getTime() + HOUR);
    if (time[4]) {
      const end = zonedTime(zone ?? userZone, year, date.m, date.d, pm(Number(time[4]), time[6]), Number(time[5] ?? 0));
      if (end > startsAt && end.getTime() - startsAt.getTime() <= 8 * HOUR) endsAt = end;
    }
    return [{ startsAt, endsAt, reasons: reasons.filter((r): r is string => r !== null) }];
  });
  const first = found[0];
  if (!first) return null;
  if (new Set(found.map((f) => f.startsAt.getTime())).size > 1) first.reasons.push('The email mentions more than one time.');
  return { startsAt: first.startsAt, endsAt: first.endsAt, confirmReason: first.reasons.join(' ') || null };
}

export const meetingLink = (text: string): string | null =>
  /https:\/\/(?:[\w-]+\.)*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|calendly\.com)\/[^\s<>")\]]+/i.exec(text)?.[0]?.replace(/[.,]+$/, '') ?? null;
