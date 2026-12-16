import type { ApplicationStatus, AutomationMode, HostPermissionLevel, SubmissionStatus } from '../generated/prisma/enums.js';
import { isBeforeApplying } from '../applications/status.js';
import { restrictedPlatform } from './host-policy.js';

export interface PermissionInput {
  automationEnabled: boolean;
  mode: AutomationMode;
  automaticConsent: boolean;
  /** The user pressed the button for this application, after seeing the answers. */
  approvedByUser: boolean;
  action: 'fill' | 'submit';
  applyUrl: string | null;
  hostLevel: HostPermissionLevel | null;
  status: ApplicationStatus;
  hasResume: boolean;
  openIssues: string[];
  attempts: SubmissionStatus[];
  submittedToday: number;
  dailyLimit: number;
  score: number | null;
  minScore: number;
}

/**
 * Every condition for opening a form with the browser. Returns the reasons against it,
 * so an empty list is the only way to proceed. Pure, and checked again right before submitting.
 */
export function reasonsAgainst(p: PermissionInput): string[] {
  const r: string[] = [];
  const submit = p.action === 'submit';
  if (!p.automationEnabled) r.push('Automation is turned off on the server (AUTOMATION_ENABLED).');
  if (p.mode === 'MANUAL') r.push('You are in manual mode, so CareerPilot does not open application forms.');
  const host = p.applyUrl && URL.canParse(p.applyUrl) ? new URL(p.applyUrl).host : null;
  if (!host) r.push('This job has no application address.');
  else {
    const platform = restrictedPlatform(host);
    if (platform) r.push(`${platform.name} cannot be automated. ${platform.reason}`);
    else if (!p.hostLevel) r.push(`You have not allowed automation on ${host}. Check the site’s terms, then add it in Preferences.`);
    else if (submit && p.hostLevel !== 'SUBMIT') r.push(`You allowed CareerPilot to fill forms on ${host}, but not to submit them.`);
  }
  if (!isBeforeApplying(p.status)) r.push('This application was already sent or closed.');
  if (p.attempts.includes('VERIFIED')) r.push('CareerPilot already submitted this application.');
  if (p.attempts.includes('UNCERTAIN') || p.attempts.includes('SUBMITTING')) r.push('An earlier attempt may have been received. Say whether it was before trying again.');
  if (!p.hasResume) r.push('No resume is selected.');
  r.push(...p.openIssues);
  if (submit && p.submittedToday >= p.dailyLimit) r.push(`The limit of ${p.dailyLimit} submitted applications a day is reached.`);
  if (submit && !p.approvedByUser) {
    if (p.mode !== 'AUTOMATIC' || !p.automaticConsent) r.push('Your approval is needed before submitting.');
    else if (p.score === null || p.score < p.minScore) r.push(`The match score is below ${p.minScore}, your minimum for automatic applications.`);
  }
  return r;
}
