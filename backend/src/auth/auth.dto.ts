import { z } from 'zod';

export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(200)
  .refine((p) => new Set(p).size >= 5, 'Use a less repetitive password');

export const loginSchema = z.object({ email: z.email().max(254), password: z.string().min(1).max(200) });

export const bootstrapSchema = z.object({
  email: z.email().max(254),
  password: passwordSchema,
  fullName: z.string().trim().min(1).max(120).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});

export const accountSchema = z.object({
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown time zone'),
});

export type LoginDto = z.infer<typeof loginSchema>;
export type BootstrapDto = z.infer<typeof bootstrapSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;
export type AccountDto = z.infer<typeof accountSchema>;
