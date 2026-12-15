import { z } from 'zod';
import { ACTIVITY_STATUSES, INTERVIEW_MODES, INTERVIEW_STATUSES } from '@visitflow/domain';
import { IsoDateTime, Uuid } from './common.js';

export const InterviewStatus = z.enum(INTERVIEW_STATUSES);
export const InterviewMode = z.enum(INTERVIEW_MODES);
export const ActivityStatus = z.enum(ACTIVITY_STATUSES);
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const Panelist = z.object({ userId: Uuid, name: z.string(), isLead: z.boolean() });

export const Interview = z.object({
  id: Uuid,
  candidate: z.object({ id: Uuid, fullName: z.string(), phone: z.string().nullable(), email: z.string().nullable() }),
  position: z.object({ id: Uuid, title: z.string() }).nullable(),
  locationId: Uuid,
  room: z.object({ id: Uuid, name: z.string(), floor: z.string().nullable() }).nullable(),
  roundNo: z.number().int(),
  roundType: z.string(),
  mode: InterviewMode,
  /** Hidden (empty) for viewers without topic access, e.g. security. */
  topics: z.array(z.string()),
  meetingLink: z.string().nullable(),
  notes: z.string().nullable(),
  scheduledStart: IsoDateTime,
  scheduledEnd: IsoDateTime,
  status: InterviewStatus,
  actualStart: IsoDateTime.nullable(),
  actualEnd: IsoDateTime.nullable(),
  cancelReason: z.string().nullable(),
  panelists: z.array(Panelist),
  ownerId: Uuid.nullable(),
  /** Candidate presence for this interview's day, derived. */
  arrival: z.object({ visitId: Uuid.nullable(), activity: ActivityStatus.nullable(), checkedInAt: IsoDateTime.nullable(), photoMediaId: Uuid.nullable() }),
  overrun: z.boolean(),
  version: z.number().int(),
});
export type Interview = z.infer<typeof Interview>;

const topics = z.array(z.string().trim().min(1).max(80)).max(20);

const InterviewFields = z.object({
  candidateId: Uuid,
  positionId: Uuid.nullish(),
  locationId: Uuid,
  roomId: Uuid.nullish(),
  roundNo: z.number().int().min(1).max(20).default(1),
  roundType: z.string().trim().min(1).max(60).default('Technical'),
  mode: InterviewMode.default('IN_PERSON'),
  topics: topics.default([]),
  meetingLink: z.url().nullish(),
  notes: z.string().trim().max(2000).nullish(),
  scheduledStart: IsoDateTime,
  scheduledEnd: IsoDateTime,
  panelistIds: z.array(Uuid).min(1, 'Assign at least one interviewer').max(10),
  leadPanelistId: Uuid.nullish(),
  ownerId: Uuid.nullish(),
  /** Proceed even if an interviewer or the candidate is double-booked (room clashes are never allowed). */
  allowConflicts: z.boolean().default(false),
});

const slotRules = <T extends z.ZodType<{ scheduledStart?: string; scheduledEnd?: string; mode?: string; roomId?: string | null }>>(s: T) =>
  s
    .refine((v) => !v.scheduledStart || !v.scheduledEnd || new Date(v.scheduledEnd) > new Date(v.scheduledStart), {
      message: 'End must be after start',
      path: ['scheduledEnd'],
    })
    .refine((v) => v.mode !== 'IN_PERSON' || !!v.roomId, { message: 'In-person interviews need a room', path: ['roomId'] });

export const CreateInterviewInput = slotRules(InterviewFields);
export type CreateInterviewInput = z.infer<typeof CreateInterviewInput>;

export const UpdateInterviewInput = slotRules(
  InterviewFields.omit({ candidateId: true })
    .partial()
    .extend({ version: z.number().int(), reason: z.string().trim().max(500).nullish(), allowConflicts: z.boolean().default(false) }),
);
export type UpdateInterviewInput = z.infer<typeof UpdateInterviewInput>;

export const CancelInterviewInput = z.object({ version: z.number().int(), reason: z.string().trim().min(3).max(500) });
export const InterviewActionInput = z.object({ version: z.number().int() });

export const ConflictCheckInput = z.object({
  excludeInterviewId: Uuid.nullish(),
  candidateId: Uuid.nullish(),
  roomId: Uuid.nullish(),
  panelistIds: z.array(Uuid).default([]),
  scheduledStart: IsoDateTime,
  scheduledEnd: IsoDateTime,
});
export type ConflictCheckInput = z.infer<typeof ConflictCheckInput>;

export const Conflict = z.object({
  kind: z.enum(['ROOM', 'INTERVIEWER', 'CANDIDATE']),
  interviewId: Uuid,
  label: z.string(),
  scheduledStart: IsoDateTime,
  scheduledEnd: IsoDateTime,
});
export type Conflict = z.infer<typeof Conflict>;

export const InterviewListQuery = z.object({
  date: IsoDate.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  locationId: Uuid.optional(),
  interviewerId: Uuid.optional(),
  candidateId: Uuid.optional(),
  roomId: Uuid.optional(),
  status: InterviewStatus.optional(),
  mine: z.coerce.boolean().optional(),
});
export type InterviewListQuery = z.infer<typeof InterviewListQuery>;

export const InterviewHistoryEntry = z.object({
  id: Uuid,
  changeType: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  reason: z.string().nullable(),
  actorName: z.string().nullable(),
  at: IsoDateTime,
});
