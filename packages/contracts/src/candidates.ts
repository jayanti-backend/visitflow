import { z } from 'zod';
import { IsoDateTime, PageQuery, Uuid, page } from './common.js';

export const PhoneE164 = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +919876543210'));

/**
 * Fields vary by viewer: interviewers see a masked phone and no notes;
 * the security desk sees only what it needs to identify and contact the candidate.
 */
export const Candidate = z.object({
  id: Uuid,
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  currentCompany: z.string().nullable(),
  experienceYears: z.number().int().nullable(),
  source: z.string().nullable(),
  notes: z.string().nullable(),
  version: z.number().int(),
  createdAt: IsoDateTime,
});
export type Candidate = z.infer<typeof Candidate>;
export const CandidatePage = page(Candidate);

export const CandidateInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.email().trim().toLowerCase().nullish(),
  phone: PhoneE164.nullish(),
  currentCompany: z.string().trim().max(120).nullish(),
  experienceYears: z.number().int().min(0).max(60).nullish(),
  source: z.string().trim().max(60).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});
export type CandidateInput = z.infer<typeof CandidateInput>;

export const UpdateCandidateInput = CandidateInput.partial().extend({ version: z.number().int() });
export type UpdateCandidateInput = z.infer<typeof UpdateCandidateInput>;

export const CandidateListQuery = PageQuery.extend({ q: z.string().trim().max(100).optional() });
export type CandidateListQuery = z.infer<typeof CandidateListQuery>;

export const DuplicateQuery = z.object({ phone: z.string().optional(), email: z.string().optional() });

export const MergeCandidateInput = z.object({ sourceId: Uuid });
