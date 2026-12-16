// Mirrors the API responses. See docs/API.md.

export const APPLICATION_STATUSES = ['SAVED', 'INTERESTED', 'PENDING_REVIEW', 'READY_TO_APPLY', 'APPLIED', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'REJECTED', 'ON_HOLD', 'WITHDRAWN'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const WORK_MODES = ['REMOTE', 'HYBRID', 'ONSITE'] as const;
export type WorkMode = (typeof WORK_MODES)[number];
export const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'TEMPORARY'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export type AutomationMode = 'MANUAL' | 'ASSISTED' | 'AUTOMATIC';
export const EVENT_TYPES = ['INTERVIEW', 'TECHNICAL_ROUND', 'HR_ROUND', 'ASSESSMENT', 'FOLLOW_UP', 'DEADLINE', 'CUSTOM'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type EventStatus = 'NEEDS_CONFIRMATION' | 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
export const EMAIL_CLASSES = ['APPLICATION_CONFIRMATION', 'REJECTION', 'ASSESSMENT', 'INTERVIEW', 'OFFER', 'RECRUITER_RESPONSE', 'OTHER'] as const;
export type EmailClass = (typeof EMAIL_CLASSES)[number];
export const NOTIFICATION_TYPES = ['JOB_MATCH', 'APPLICATION', 'REVIEW_NEEDED', 'EMAIL_UPDATE', 'INTERVIEW', 'REMINDER', 'AI_BUDGET', 'SYSTEM'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface User { id: string; email: string; timezone: string; createdAt: string; passwordChangedAt: string }

export interface Education { id: string; institution: string; degree: string | null; fieldOfStudy: string | null; startDate: string | null; endDate: string | null; grade: string | null; description: string | null }
export interface Experience { id: string; company: string; title: string; location: string | null; startDate: string | null; endDate: string | null; isCurrent: boolean; highlights: string[] }
export interface Skill { id: string; name: string; category: string | null; years: string | null }
export interface Project { id: string; name: string; url: string | null; description: string | null; technologies: string[]; highlights: string[] }
export interface Certification { id: string; name: string; issuer: string | null; issuedOn: string | null; expiresOn: string | null; credentialUrl: string | null }

export interface Profile {
  fullName: string | null; email: string | null; phone: string | null; location: string | null; headline: string | null; summary: string | null;
  linkedinUrl: string | null; githubUrl: string | null; portfolioUrl: string | null; achievements: string[]; yearsExperience: string | null; experienceLevel: string | null;
  noticePeriodDays: number | null; salaryExpectationMin: number | null; salaryExpectationMax: number | null; salaryCurrency: string;
  employmentTypes: EmploymentType[]; workModes: WorkMode[]; preferredRoles: string[]; preferredCompanies: string[]; preferredLocations: string[];
  education: Education[]; experience: Experience[]; skills: Skill[]; projects: Project[]; certifications: Certification[];
  completeness: { complete: boolean; missing: string[] };
}

export interface ResumeVersion {
  id: string; version: number; fileName: string; mimeType: string; sizeBytes: number; parseStatus: 'PENDING' | 'PARSED' | 'FAILED'; parseError: string | null; parsedBy: string | null; createdAt: string;
  provenance: { method: 'ai' | 'rules'; rejectedClaims: string[] } | null;
}
export interface Resume { id: string; name: string; kind: 'ORIGINAL' | 'GENERATED'; isDefault: boolean; updatedAt: string; versions: ResumeVersion[]; targetJob: { id: string; title: string; company: string } | null }
export interface ParsedResume {
  contact: Record<'fullName' | 'email' | 'phone' | 'location' | 'linkedinUrl' | 'githubUrl' | 'portfolioUrl', string | null>; summary: string | null; skills: string[];
  experience: { company: string; title: string; startDate: string | null; endDate: string | null; isCurrent: boolean; highlights: string[] }[];
  education: { institution: string; degree: string | null; fieldOfStudy: string | null; startDate: string | null; endDate: string | null }[];
  projects: { name: string; technologies: string[]; highlights: string[] }[]; certifications: { name: string; issuer: string | null }[];
}
export interface ResumeVersionDetails extends ResumeVersion { extractedText: string | null; parsedData: ParsedResume | null; resume: { id: string; name: string; kind: Resume['kind'] } }

export interface Preferences {
  roles: string[]; keywords: string[]; locations: string[]; salaryMin: number | null; salaryCurrency: string; experienceMin: number | null; experienceMax: number | null;
  employmentTypes: EmploymentType[]; workModes: WorkMode[]; preferredCompanies: string[]; excludedCompanies: string[]; excludedKeywords: string[];
  weightSkills: number; weightExperience: number; weightRole: number; weightLocation: number; weightSalary: number;
  minMatchScore: number; aiMatchThreshold: number; automationMode: AutomationMode; automaticConsentAt: string | null; autoApplyMinScore: number; maxApplicationsPerDay: number;
  discoveryEnabled: boolean; discoveryIntervalHours: number; emailSyncIntervalMinutes: number; notificationSettings: Partial<Record<NotificationType, boolean>>;
}
export interface HostPermission { id: string; host: string; level: 'FILL' | 'SUBMIT'; basis: string; confirmedAt: string }
export interface SavedAnswer { id: string; question: string; category: string; answer: string; updatedAt: string }

export interface SourceType { type: string; label: string; availability: 'available' | 'needs-configuration' | 'restricted'; identifierLabel: string | null; help: string }
export interface JobSource { id: string; type: string; name: string; identifier: string; enabled: boolean; lastRunAt: string | null; lastError: string | null; lastCount: number | null; _count: { jobs: number } }

export interface JobSummary {
  id: string; title: string; company: string; location: string | null; workMode: WorkMode | null; employmentType: EmploymentType | null; url: string | null; sourceType: string; status: 'ACTIVE' | 'DISMISSED' | 'EXPIRED';
  salaryMin: number | null; salaryMax: number | null; salaryCurrency: string | null; experienceMin: number | null; experienceMax: number | null; postedAt: string | null; firstSeenAt: string;
  match: { score: number; aiEvaluated: boolean; explanation: string } | null; application: { id: string; status: ApplicationStatus } | null;
}
export type MatchCategory = 'skills' | 'experience' | 'role' | 'location' | 'salary';
export interface JobMatch {
  score: number; breakdown: Record<MatchCategory, { score: number | null; note: string }>; weights: Record<MatchCategory, number>; matchedSkills: string[]; missingSkills: string[];
  strengths: string[]; weaknesses: string[]; explanation: string; aiEvaluated: boolean; evaluatedAt: string;
}
export interface JobDetails extends Omit<JobSummary, 'match'> { description: string; applyUrl: string | null; match: JobMatch | null; source: { name: string } | null }

export interface ApplicationSummary {
  id: string; status: ApplicationStatus; nextStatuses: ApplicationStatus[]; notes: string | null; appliedAt: string | null; updatedAt: string; reviewReasons: string[];
  job: { id: string; title: string; company: string; location: string | null; workMode: WorkMode | null; url: string | null; match: { score: number } | null };
  resumeVersion: { id: string; version: number; fileName: string; resume: { name: string; kind: Resume['kind'] } } | null;
}
export interface Question {
  id: string; label: string; fieldType: string; options: string[]; required: boolean; category: string; highImpact: boolean; answer: string | null; answerSource: 'NONE' | 'PROFILE' | 'SAVED_ANSWER' | 'AI' | 'USER';
  suggestion: string | null; issue: string | null;
}
export interface Attempt {
  id: string; status: 'STARTED' | 'FILLED' | 'SUBMITTING' | 'VERIFIED' | 'UNCERTAIN' | 'BLOCKED' | 'FAILED' | 'NOT_SUBMITTED'; startedAt: string; finishedAt: string | null; finalUrl: string | null; evidenceText: string | null; error: string | null; hasScreenshot: boolean;
}
export interface ApplicationDetails extends ApplicationSummary {
  applicationUrl: string | null; coverLetter: string | null; coverLetterBy: Question['answerSource']; preparedAt: string | null; followUpDraft: string | null; source: string;
  history: { id: string; fromStatus: ApplicationStatus | null; toStatus: ApplicationStatus; origin: string; note: string | null; createdAt: string }[];
  questions: Question[]; attempts: Attempt[]; emails: { id: string; subject: string; fromAddress: string; receivedAt: string; classification: EmailClass; reviewState: string }[];
  events: { id: string; title: string; startsAt: string; type: EventType; status: EventStatus }[]; automation: { fillBlockedBy: string[]; submitBlockedBy: string[] };
}

export interface CalendarEvent {
  id: string; type: EventType; status: EventStatus; title: string; description: string | null; location: string | null; startsAt: string; endsAt: string; allDay: boolean; reminderMinutes: number | null; confirmReason: string | null; applicationId: string | null;
  application: { id: string; job: { title: string; company: string } } | null; interview: { round: string | null; interviewer: string | null; meetingUrl: string | null; outcome: string | null } | null;
}

export interface EmailStatus { configured: boolean; accounts: { id: string; emailAddress: string; status: 'CONNECTED' | 'NEEDS_RECONNECT'; lastSyncedAt: string | null; lastError: string | null }[] }
export interface EmailEvent {
  id: string; subject: string; fromName: string | null; fromAddress: string; snippet: string | null; receivedAt: string; classification: EmailClass; confidence: string; classifiedBy: string; evidence: string[];
  reviewState: 'APPLIED' | 'NEEDS_REVIEW' | 'INFORMATIONAL' | 'CORRECTED' | 'IGNORED'; applicationId: string | null; application: { id: string; status: ApplicationStatus; job: { title: string; company: string } } | null;
}

export interface Budget { month: string; limit: number; spent: number; remaining: number; warnAtPercent: number; resetsAt: string }
export interface AiStatus {
  keySet: boolean; model: string | null; configured: boolean; budget: Budget; waitingTasks: number; limits: { maxInputTokens: number; maxOutputTokens: number; maxRetries: number; costMultiplier: number };
  month: { byType: { requestType: string; requests: number; cost: number; inputTokens: number; outputTokens: number }[]; byStatus: Record<string, number> };
  prices: { model: string; inputPerMillion: string; outputPerMillion: string; source: string; endpoints: string[]; verifiedAt: string | null; lastTestedAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null }[];
}
export interface AiUsage { id: string; model: string; endpoint: string | null; requestType: string; status: string; inputTokens: number; outputTokens: number; estimatedCost: string; errorMessage: string | null; latencyMs: number | null; createdAt: string }
export interface AiModel { id: string; name: string; endpoints: string[]; inputPerMillion: number | null; outputPerMillion: number | null }

export interface Dashboard {
  jobs: { discovered: number; newThisWeek: number; matched: number; minScore: number }; applications: { total: number; sent: number; interviewed: number; offered: number; rejected: number };
  upcoming: { id: string; title: string; type: EventType; status: EventStatus; startsAt: string }[];
  activity: { id: string; fromStatus: ApplicationStatus | null; toStatus: ApplicationStatus; origin: string; createdAt: string; application: { id: string; job: { title: string; company: string } } }[];
  topMatches: { id: string; title: string; company: string; location: string | null; match: { score: number } | null }[]; reviews: { id: string; reviewReasons: string[]; job: { title: string; company: string } }[];
  emailReviews: number; aiBudget: Budget; automationMode: AutomationMode; setup: Record<'profile' | 'resume' | 'preferences' | 'sources' | 'email', boolean>; weekly: { weekStart: string; applications: number }[];
}
export interface Notification { id: string; type: NotificationType; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
export interface Task { id: string; type: string; status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'RETRY_SCHEDULED'; waitingFor: string | null; lastError: string | null; result: Record<string, unknown> | null }
export interface TaskRow extends Task { attempts: number; maxAttempts: number; runAt: string; createdAt: string; finishedAt: string | null; cancelRequested: boolean }
export interface Health {
  worker: { enabled: boolean; running: number; lastPollAt: string | null }; schedulerEnabled: boolean; automationEnabled: boolean; bootstrapSecretSet: boolean; integrations: { ai: boolean; gmail: boolean; adzuna: boolean };
}
export interface DataExport { id: string; status: string; sizeBytes: number | null; createdAt: string; expiresAt: string }
