import { z } from 'zod';
import { EmploymentType, WorkMode } from '../generated/prisma/enums.js';

const blankToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);

/** Optional text: "" and null both clear the field, a missing key leaves it alone. */
export const optText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable().optional());
export const reqText = (max: number) => z.string().trim().min(1, 'Required').max(max);
export const optUrl = z.preprocess(
  blankToNull,
  z
    .url()
    .max(500)
    .refine((u) => /^https?:\/\//i.test(u), 'Use a web address')
    .nullable()
    .optional(),
);
export const optInt = (min: number, max: number) =>
  z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(min).max(max).nullable().optional());
export const optNumber = (min: number, max: number) =>
  z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(min).max(max).nullable().optional());

export const textList = (maxItems = 50, maxLength = 120) =>
  z
    .array(z.string().trim().max(maxLength))
    .max(maxItems)
    .transform((items) => {
      const seen = new Set<string>();
      return items.filter((i) => i && !seen.has(i.toLowerCase()) && seen.add(i.toLowerCase()));
    });

/** "2023", "2023-07" or "2023-07-15": resumes rarely give a full date, and inventing one would be false. */
export const partialDate = z.preprocess(
  blankToNull,
  z.string().regex(/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/, 'Use YYYY, YYYY-MM or YYYY-MM-DD').nullable().optional(),
);
export const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');
export const employmentTypes = z.array(z.enum(EmploymentType)).max(5);
export const workModes = z.array(z.enum(WorkMode)).max(3);
export const uuid = z.uuid();
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};
