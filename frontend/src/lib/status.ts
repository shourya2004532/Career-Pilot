import type { ApplicationStatus, EventType } from '@/api/types';
import type { Tone } from '@/components/ui/badge';

/** The holder colour on the left edge of a strip. */
export const HOLDER: Record<ApplicationStatus, string> = {
  SAVED: '#8798aa', INTERESTED: '#6f9bd8', PENDING_REVIEW: '#dba514', READY_TO_APPLY: '#1d5bb0', APPLIED: '#172a45', ASSESSMENT: '#7a4fa3', INTERVIEW: '#0f7c86', OFFER: '#1c6b49', REJECTED: '#a82f24', ON_HOLD: '#b5894a', WITHDRAWN: '#b3bcc6',
};
export const TONE: Record<ApplicationStatus, Tone> = {
  SAVED: 'neutral', INTERESTED: 'neutral', PENDING_REVIEW: 'warn', READY_TO_APPLY: 'info', APPLIED: 'info', ASSESSMENT: 'info', INTERVIEW: 'info', OFFER: 'good', REJECTED: 'bad', ON_HOLD: 'neutral', WITHDRAWN: 'neutral',
};
export const EVENT_COLOR: Record<EventType, string> = {
  INTERVIEW: '#0f7c86', TECHNICAL_ROUND: '#0f7c86', HR_ROUND: '#0f7c86', ASSESSMENT: '#7a4fa3', FOLLOW_UP: '#1d5bb0', DEADLINE: '#a82f24', CUSTOM: '#5b6b7d',
};
export const scoreColor = (score: number | null | undefined): string => (score == null ? '#8798aa' : score >= 75 ? '#1c6b49' : score >= 50 ? '#1d5bb0' : '#b5894a');
