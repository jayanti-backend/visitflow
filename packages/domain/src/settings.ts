/**
 * System settings: keys, types and defaults. Stored in `system_settings` (jsonb);
 * missing keys fall back to these defaults.
 */
export interface SystemSettings {
  /** Second checkout reminder, minutes after the last interview's scheduled end. */
  checkoutReminder2AfterMin: number;
  /** Escalate to security + TA, minutes after the last interview's scheduled end. */
  escalateSecurityTaAfterMin: number;
  /** Local time (HH:mm, location timezone) at which the EOD report runs. */
  eodTime: string;
  /** ISO weekdays (1=Mon … 7=Sun) on which EOD runs. */
  workingDays: number[];
  /** Candidate may arrive this many minutes before the first interview and still be "expected". */
  expectedEarlyWindowMin: number;
  /** After first start + grace, an un-arrived candidate shows as LATE. */
  lateGraceMin: number;
  photoRetentionDays: number;
  candidatePiiRetentionDays: number;
  /** Version of the consent notice shown at photo capture. */
  consentNoticeVersion: string;
}

export const DEFAULT_SETTINGS: SystemSettings = {
  checkoutReminder2AfterMin: 30,
  escalateSecurityTaAfterMin: 60,
  eodTime: '19:00',
  workingDays: [1, 2, 3, 4, 5, 6],
  expectedEarlyWindowMin: 60,
  lateGraceMin: 15,
  photoRetentionDays: 90,
  candidatePiiRetentionDays: 365,
  consentNoticeVersion: '2026-12-v1',
};

export type SettingKey = keyof SystemSettings;
export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];
