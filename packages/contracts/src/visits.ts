import { z } from 'zod';
import { CHECKOUT_METHODS } from '@visitflow/domain';
import { CandidateInput } from './candidates.js';
import { IsoDateTime, Uuid } from './common.js';
import { ActivityStatus, IsoDate } from './interviews.js';

export const CheckoutMethod = z.enum(CHECKOUT_METHODS);

export const CheckInInput = z
  .object({
    locationId: Uuid,
    candidateId: Uuid.nullish(),
    newCandidate: CandidateInput.nullish(),
    interviewIds: z.array(Uuid).max(10).default([]),
    photoMediaId: Uuid.nullish(),
    photoSkipReason: z.string().trim().min(3).max(300).nullish(),
    consentAccepted: z.boolean().default(false),
    badgeNo: z.string().trim().max(30).nullish(),
    idProofType: z.enum(['AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENCE', 'VOTER_ID', 'OTHER']).nullish(),
    idProofLast4: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{4}$/, 'Last 4 characters only')
      .nullish(),
    /** Backdated entry (e.g. paper log during an outage). Requires backfillReason. */
    entryTime: IsoDateTime.nullish(),
    backfillReason: z.string().trim().max(300).nullish(),
    notes: z.string().trim().max(1000).nullish(),
  })
  .refine((v) => !!v.candidateId !== !!v.newCandidate, { message: 'Give either an existing candidate or new candidate details', path: ['candidateId'] })
  .refine((v) => !!v.photoMediaId || !!v.photoSkipReason, { message: 'Capture a photo or give a reason for skipping it', path: ['photoMediaId'] })
  .refine((v) => !v.photoMediaId || v.consentAccepted, { message: 'Candidate consent is required to keep a photo', path: ['consentAccepted'] });
export type CheckInInput = z.infer<typeof CheckInInput>;

export const CheckOutInput = z.object({
  version: z.number().int(),
  method: CheckoutMethod.default('DESK'),
  exitTime: IsoDateTime.nullish(),
  reason: z.string().trim().max(500).nullish(),
});
export type CheckOutInput = z.infer<typeof CheckOutInput>;

export const UpdateVisitInput = z.object({
  version: z.number().int(),
  badgeNo: z.string().trim().max(30).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  /** Link interviews scheduled after an unscheduled walk-in arrived. */
  addInterviewIds: z.array(Uuid).max(10).optional(),
});
export type UpdateVisitInput = z.infer<typeof UpdateVisitInput>;

export const BoardInterview = z.object({
  id: Uuid,
  status: z.string(),
  mode: z.string(),
  scheduledStart: IsoDateTime,
  scheduledEnd: IsoDateTime,
  roomName: z.string().nullable(),
  roundType: z.string(),
  panelists: z.array(z.string()),
  overrun: z.boolean(),
});

/** One row per candidate on the live board / expected list. */
export const BoardEntry = z.object({
  candidate: z.object({ id: Uuid, fullName: z.string(), phone: z.string().nullable(), email: z.string().nullable() }),
  visit: z
    .object({
      id: Uuid,
      presence: z.enum(['INSIDE', 'CHECKED_OUT']),
      checkedInAt: IsoDateTime,
      checkedOutAt: IsoDateTime.nullable(),
      checkoutMethod: CheckoutMethod.nullable(),
      badgeNo: z.string().nullable(),
      hasPhoto: z.boolean(),
      photoMediaId: Uuid.nullable(),
      isUnscheduled: z.boolean(),
      carriedOver: z.boolean(),
      version: z.number().int(),
    })
    .nullable(),
  activity: ActivityStatus.nullable(),
  interviews: z.array(BoardInterview),
});
export type BoardEntry = z.infer<typeof BoardEntry>;

export const BoardQuery = z.object({ date: IsoDate.optional(), locationId: Uuid.optional() });
export type BoardQuery = z.infer<typeof BoardQuery>;

export const VisitDetail = z.object({
  id: Uuid,
  candidateId: Uuid,
  candidateName: z.string(),
  presence: z.enum(['INSIDE', 'CHECKED_OUT']),
  checkedInAt: IsoDateTime,
  checkedInByName: z.string().nullable(),
  checkinBackfillReason: z.string().nullable(),
  checkedOutAt: IsoDateTime.nullable(),
  checkedOutByName: z.string().nullable(),
  checkoutMethod: CheckoutMethod.nullable(),
  checkoutReason: z.string().nullable(),
  isUnscheduled: z.boolean(),
  badgeNo: z.string().nullable(),
  hasPhoto: z.boolean(),
  photoMediaId: Uuid.nullable(),
  photoSkipReason: z.string().nullable(),
  idProofType: z.string().nullable(),
  idProofLast4: z.string().nullable(),
  notes: z.string().nullable(),
  version: z.number().int(),
  interviewIds: z.array(Uuid),
});
export type VisitDetail = z.infer<typeof VisitDetail>;
