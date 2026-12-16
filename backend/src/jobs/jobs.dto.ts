import { z } from 'zod';
import { optInt, optText, optUrl, pageQuery, reqText, uuid } from '../common/schemas.js';
import { EmploymentType, JobSourceType, JobStatus, WorkMode } from '../generated/prisma/enums.js';

const empty = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === '' ? undefined : v), s.optional());

export const jobQuerySchema = z.object({
  ...pageQuery,
  search: empty(z.string().trim().max(200)),
  status: z.enum(JobStatus).default('ACTIVE'),
  source: empty(z.enum(JobSourceType)),
  workMode: empty(z.enum(WorkMode)),
  employmentType: empty(z.enum(EmploymentType)),
  location: empty(z.string().trim().max(120)),
  minScore: empty(z.coerce.number().int().min(0).max(100)),
  saved: empty(z.enum(['true', 'false'])),
  sort: z.enum(['score', 'newest', 'posted']).default('score'),
});
export type JobQuery = z.infer<typeof jobQuerySchema>;

/** A job the user pastes in, for example from LinkedIn or Naukri. */
export const manualJobSchema = z.object({
  title: reqText(300), company: reqText(200), location: optText(200), url: optUrl, description: reqText(50_000),
  workMode: z.enum(WorkMode).nullish(), employmentType: z.enum(EmploymentType).nullish(),
  salaryMin: optInt(0, 2_000_000_000), salaryMax: optInt(0, 2_000_000_000),
});
export type ManualJobDto = z.infer<typeof manualJobSchema>;

export const jobStatusSchema = z.object({ status: z.enum(['ACTIVE', 'DISMISSED']) });
export const rematchSchema = z.object({ jobId: uuid.optional() });
