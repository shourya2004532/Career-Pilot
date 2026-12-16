import { z } from 'zod';
import { currency, employmentTypes, optInt, optNumber, optText, optUrl, partialDate, reqText, textList, workModes } from '../common/schemas.js';

export const profileSchema = z
  .object({
    fullName: optText(120),
    email: z.preprocess((v) => (v === '' ? null : v), z.email().max(254).nullable().optional()),
    phone: optText(40),
    location: optText(160),
    headline: optText(160),
    summary: optText(2000),
    linkedinUrl: optUrl,
    githubUrl: optUrl,
    portfolioUrl: optUrl,
    achievements: textList(30, 500),
    yearsExperience: optNumber(0, 60),
    experienceLevel: optText(60),
    noticePeriodDays: optInt(0, 365),
    salaryExpectationMin: optInt(0, 2_000_000_000),
    salaryExpectationMax: optInt(0, 2_000_000_000),
    salaryCurrency: currency,
    employmentTypes,
    workModes,
    preferredRoles: textList(),
    preferredCompanies: textList(),
    preferredLocations: textList(),
  })
  .partial()
  .refine(
    (p) => p.salaryExpectationMin == null || p.salaryExpectationMax == null || p.salaryExpectationMin <= p.salaryExpectationMax,
    { path: ['salaryExpectationMax'], message: 'Must not be lower than the minimum' },
  );
export type ProfileDto = z.infer<typeof profileSchema>;

const position = z.coerce.number().int().min(0).max(1000).optional();

export const sectionSchemas = {
  education: z.object({
    institution: reqText(200), degree: optText(200), fieldOfStudy: optText(200), startDate: partialDate, endDate: partialDate,
    grade: optText(60), description: optText(2000), position,
  }),
  experience: z.object({
    company: reqText(200), title: reqText(200), location: optText(160), startDate: partialDate, endDate: partialDate,
    isCurrent: z.boolean().default(false), highlights: textList(30, 600).default([]), position,
  }),
  skills: z.object({ name: reqText(80), category: optText(80), years: optNumber(0, 60) }),
  projects: z.object({
    name: reqText(200), url: optUrl, description: optText(2000), technologies: textList(40, 80).default([]),
    highlights: textList(20, 600).default([]), position,
  }),
  certifications: z.object({
    name: reqText(200), issuer: optText(200), issuedOn: partialDate, expiresOn: partialDate, credentialUrl: optUrl, position,
  }),
} as const;

export type Section = keyof typeof sectionSchemas;
export const sectionSchema = z.enum(['education', 'experience', 'skills', 'projects', 'certifications']);
