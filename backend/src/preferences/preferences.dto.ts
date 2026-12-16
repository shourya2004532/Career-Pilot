import { z } from 'zod';
import { currency, employmentTypes, optInt, reqText, textList, workModes } from '../common/schemas.js';
import { AutomationMode, HostPermissionLevel, NotificationType, QuestionCategory } from '../generated/prisma/enums.js';

const weight = z.coerce.number().int().min(0).max(100);
export const NOTIFICATION_TYPES = Object.values(NotificationType);

export const preferencesSchema = z
  .object({
    roles: textList(), keywords: textList(), locations: textList(),
    salaryMin: optInt(0, 2_000_000_000), salaryCurrency: currency,
    experienceMin: optInt(0, 60), experienceMax: optInt(0, 60),
    employmentTypes, workModes,
    preferredCompanies: textList(100), excludedCompanies: textList(200), excludedKeywords: textList(100),
    weightSkills: weight, weightExperience: weight, weightRole: weight, weightLocation: weight, weightSalary: weight,
    minMatchScore: weight, aiMatchThreshold: weight, autoApplyMinScore: weight,
    maxApplicationsPerDay: z.coerce.number().int().min(1).max(50),
    discoveryEnabled: z.boolean(),
    discoveryIntervalHours: z.coerce.number().int().min(1).max(168),
    emailSyncIntervalMinutes: z.coerce.number().int().min(10).max(1440),
    notificationSettings: z.partialRecord(z.enum(NotificationType), z.boolean()),
  })
  .partial()
  .refine((p) => p.experienceMin == null || p.experienceMax == null || p.experienceMin <= p.experienceMax, {
    path: ['experienceMax'], message: 'Must not be lower than the minimum',
  });
export type PreferencesDto = z.infer<typeof preferencesSchema>;

export const automationModeSchema = z.object({
  mode: z.enum(AutomationMode),
  /** Automatic mode submits without a review, so it needs its own explicit confirmation. */
  confirmAutomatic: z.boolean().default(false),
});
export type AutomationModeDto = z.infer<typeof automationModeSchema>;

export const hostPermissionSchema = z.object({
  host: reqText(253)
    .toLowerCase()
    .regex(/^(?=.{1,253}$)([a-z0-9-]+\.)*[a-z0-9-]+(:\d+)?$/, 'Enter a host name such as jobs.example.com'),
  level: z.enum(HostPermissionLevel),
  basis: reqText(500),
  confirmed: z.literal(true, 'Confirm that you checked the site’s terms'),
});
export type HostPermissionDto = z.infer<typeof hostPermissionSchema>;

export const savedAnswerSchema = z.object({ question: reqText(1000), category: z.enum(QuestionCategory), answer: reqText(4000) });
export type SavedAnswerDto = z.infer<typeof savedAnswerSchema>;
