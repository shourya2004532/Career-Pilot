import { z } from 'zod';
import { partialDate } from '../common/schemas.js';

const text = (max: number) => z.string().trim().max(max);
const optional = (max: number) => text(max).nullish().transform((v) => v || null);
const date = partialDate.transform((v) => v ?? null).catch(null);

/** What a parsed resume holds. It stays a suggestion until the user imports it. */
export const parsedResumeSchema = z.object({
  contact: z.object({
    fullName: optional(120), email: optional(254), phone: optional(40), location: optional(160),
    linkedinUrl: optional(500), githubUrl: optional(500), portfolioUrl: optional(500),
  }),
  summary: optional(2000),
  skills: z.array(text(80).min(1)).max(100),
  experience: z.array(z.object({
    company: text(200).min(1), title: text(200).min(1), location: optional(160), startDate: date, endDate: date,
    isCurrent: z.boolean().catch(false), highlights: z.array(text(600).min(1)).max(30),
  })).max(30),
  education: z.array(z.object({
    institution: text(200).min(1), degree: optional(200), fieldOfStudy: optional(200), startDate: date, endDate: date, grade: optional(60),
  })).max(15),
  projects: z.array(z.object({
    name: text(200).min(1), url: optional(500), description: optional(2000), technologies: z.array(text(80).min(1)).max(40),
    highlights: z.array(text(600).min(1)).max(20),
  })).max(30),
  certifications: z.array(z.object({ name: text(200).min(1), issuer: optional(200), issuedOn: date })).max(30),
});
export type ParsedResume = z.infer<typeof parsedResumeSchema>;

const lines = z.array(z.number().int().min(1)).max(30).describe('line numbers of its bullet points');
const s = (max: number) => z.string().max(max);

/**
 * The AI points at line numbers instead of copying text. That keeps the reply short,
 * and the highlights come from the resume itself, so they cannot be invented.
 */
export const aiResumeSchema = z.object({
  fullName: s(120).nullable(),
  location: s(160).nullable(),
  summaryLines: z.array(z.number().int().min(1)).max(12),
  skills: z.array(s(60)).max(60),
  experience: z.array(z.object({
    company: s(200), title: s(200), start: s(10).nullable().describe('YYYY or YYYY-MM'), end: s(10).nullable().describe('YYYY, YYYY-MM or "present"'), lines,
  })).max(15),
  education: z.array(z.object({
    institution: s(200), degree: s(200).nullable(), field: s(200).nullable(), start: s(10).nullable(), end: s(10).nullable(), grade: s(60).nullable(),
  })).max(8),
  projects: z.array(z.object({ name: s(200), tech: z.array(s(60)).max(20), lines })).max(15),
  certifications: z.array(z.object({ name: s(200), issuer: s(200).nullable(), date: s(10).nullable() })).max(15),
});
export type AiResume = z.infer<typeof aiResumeSchema>;

export const tailoringSchema = z.object({
  summary: z.string().max(700).describe('two or three plain sentences using only the given facts'),
  experienceIds: z.array(z.string()).max(12).describe('ids, most relevant first'),
  projectIds: z.array(z.string()).max(12),
  skills: z.array(z.string()).max(40).describe('skills copied exactly from the given list, most relevant first'),
  highlights: z.record(z.string(), z.array(z.number().int().min(0)).max(8)).describe('experience or project id to bullet indexes to keep, best first'),
});
export type Tailoring = z.infer<typeof tailoringSchema>;
