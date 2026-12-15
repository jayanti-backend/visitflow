import { z } from 'zod';
import type { SystemSettings as DomainSettings } from '@visitflow/domain';

const minutes = z.number().int().min(1).max(24 * 60);

export const SystemSettings = z
  .object({
    checkoutReminder2AfterMin: minutes,
    escalateSecurityTaAfterMin: minutes,
    eodTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm (24h)'),
    workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    expectedEarlyWindowMin: minutes,
    lateGraceMin: z.number().int().min(0).max(240),
    photoRetentionDays: z.number().int().min(1).max(3650),
    candidatePiiRetentionDays: z.number().int().min(30).max(3650),
    consentNoticeVersion: z.string().min(1).max(50),
  })
  .refine((s) => s.escalateSecurityTaAfterMin > s.checkoutReminder2AfterMin, {
    message: 'Escalation must come after the second reminder',
    path: ['escalateSecurityTaAfterMin'],
  }) satisfies z.ZodType<DomainSettings>;
export type SystemSettings = z.infer<typeof SystemSettings>;

/** PATCH body: any subset; validated again as a whole after merge. */
export const PatchSettingsInput = z
  .object({
    checkoutReminder2AfterMin: minutes,
    escalateSecurityTaAfterMin: minutes,
    eodTime: z.string(),
    workingDays: z.array(z.number().int()),
    expectedEarlyWindowMin: minutes,
    lateGraceMin: z.number().int(),
    photoRetentionDays: z.number().int(),
    candidatePiiRetentionDays: z.number().int(),
    consentNoticeVersion: z.string(),
  })
  .partial()
  .strict();
export type PatchSettingsInput = z.infer<typeof PatchSettingsInput>;
