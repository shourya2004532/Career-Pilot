import { z } from 'zod';
import { optText, pageQuery, reqText, uuid } from '../common/schemas.js';
import { ApplicationStatus } from '../generated/prisma/enums.js';

const empty = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === '' ? undefined : v), s.optional());

export const listSchema = z.object({ ...pageQuery, pageSize: z.coerce.number().int().min(1).max(500).default(50), status: empty(z.enum(ApplicationStatus)), search: empty(z.string().trim().max(200)) });
export const createSchema = z.object({ jobId: uuid, status: z.enum(['SAVED', 'INTERESTED']).default('SAVED') });
export const updateSchema = z.object({ notes: optText(10_000), coverLetter: optText(10_000), resumeVersionId: uuid.nullable().optional(), externalRef: optText(120) });
export const statusSchema = z.object({
  status: z.enum(ApplicationStatus), note: z.string().trim().max(1000).optional(), correction: z.boolean().default(false), appliedAt: z.coerce.date().optional(),
});
export const answersSchema = z.object({
  answers: z.array(z.object({ id: uuid, answer: z.string().max(10_000).nullable(), remember: z.boolean().default(false) })).min(1).max(200),
});
export const runSchema = z.object({ action: z.enum(['fill', 'submit']), confirmed: z.boolean().default(false) });
export const resolveSchema = z.object({ submitted: z.boolean(), note: reqText(1000) });

export type ListDto = z.infer<typeof listSchema>;
export type CreateDto = z.infer<typeof createSchema>;
export type UpdateDto = z.infer<typeof updateSchema>;
export type StatusDto = z.infer<typeof statusSchema>;
export type AnswersDto = z.infer<typeof answersSchema>;
export type RunDto = z.infer<typeof runSchema>;
export type ResolveDto = z.infer<typeof resolveSchema>;
