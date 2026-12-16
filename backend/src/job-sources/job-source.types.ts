import type { EmploymentType, JobSourceType, WorkMode } from '../generated/prisma/enums.js';

export interface JobSearchCriteria {
  roles: string[];
  keywords: string[];
  locations: string[];
  signal?: AbortSignal;
}

export interface DiscoveredJob {
  externalId: string;
  title: string;
  company: string;
  location: string | null;
  workMode: WorkMode | null;
  employmentType: EmploymentType | null;
  /** Plain text. */
  description: string;
  url: string | null;
  applyUrl: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  postedAt: Date | null;
}

export type JobDetails = DiscoveredJob;

export interface JobSourceAdapter {
  discoverJobs(criteria: JobSearchCriteria): Promise<DiscoveredJob[]>;
  getJobDetails?(jobId: string): Promise<JobDetails | null>;
}

export interface SourceDescription {
  type: JobSourceType;
  label: string;
  /** restricted: never contacted automatically; jobs from it can only be added by hand. */
  availability: 'available' | 'needs-configuration' | 'restricted';
  identifierLabel: string | null;
  help: string;
  /** True when one call returns every open job, so a missing job means it was closed. */
  complete: boolean;
}
