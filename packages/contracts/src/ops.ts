import { z } from 'zod';
import { IsoDateTime, PageQuery, Uuid, page } from './common.js';
import { IsoDate } from './interviews.js';

// ---------- Notifications ----------
export const InboxItem = z.object({
  id: Uuid,
  type: z.string(),
  title: z.string(),
  body: z.string(),
  payload: z.unknown(),
  createdAt: IsoDateTime,
  readAt: IsoDateTime.nullable(),
});
export type InboxItem = z.infer<typeof InboxItem>;
export const InboxPage = page(InboxItem).extend({ unread: z.number().int() });
export const InboxQuery = PageQuery.extend({ unreadOnly: z.coerce.boolean().optional() });
export type InboxQuery = z.infer<typeof InboxQuery>;

// ---------- EOD ----------
export const EodResolution = z.enum(['PENDING', 'FOUND_INSIDE', 'CONTACTED_LEFT', 'UNREACHABLE']);

export const EodItem = z.object({
  id: Uuid,
  visitId: Uuid,
  candidate: z.object({ id: Uuid, fullName: z.string(), phone: z.string().nullable(), email: z.string().nullable() }),
  checkedInAt: IsoDateTime,
  badgeNo: z.string().nullable(),
  hasPhoto: z.boolean(),
  photoMediaId: Uuid.nullable(),
  carriedOver: z.boolean(),
  lastInterviewEnd: IsoDateTime.nullable(),
  panelists: z.array(z.string()),
  presenceNow: z.enum(['INSIDE', 'CHECKED_OUT']),
  resolution: EodResolution,
  contactAttempts: z.array(z.object({ at: z.string(), by: z.string(), outcome: z.string(), note: z.string().optional() })),
  notes: z.string().nullable(),
  resolvedByName: z.string().nullable(),
  resolvedAt: IsoDateTime.nullable(),
});
export type EodItem = z.infer<typeof EodItem>;

export const EodReport = z.object({
  id: Uuid,
  locationId: Uuid,
  businessDate: IsoDate,
  generatedAt: IsoDateTime,
  generatedByName: z.string().nullable(),
  summary: z.object({ totalVisits: z.number(), stillInside: z.number(), carriedOver: z.number() }),
  items: z.array(EodItem),
});
export type EodReport = z.infer<typeof EodReport>;

export const EodListItem = EodReport.omit({ items: true }).extend({ pending: z.number().int() });
export type EodListItem = z.infer<typeof EodListItem>;

export const ResolveEodItemInput = z
  .object({
    resolution: z.enum(['FOUND_INSIDE', 'CONTACTED_LEFT', 'UNREACHABLE']),
    notes: z.string().trim().max(1000).nullish(),
    /** Required for CONTACTED_LEFT: when the candidate actually left (security checks them out as VERIFIED_ABSENT). */
    exitTime: IsoDateTime.nullish(),
  })
  .refine((v) => v.resolution !== 'CONTACTED_LEFT' || (!!v.exitTime && !!v.notes), {
    message: 'Exit time and notes are required when the candidate has already left',
    path: ['exitTime'],
  });
export type ResolveEodItemInput = z.infer<typeof ResolveEodItemInput>;

export const ContactAttemptInput = z.object({
  outcome: z.enum(['NO_ANSWER', 'REACHED', 'WRONG_NUMBER', 'MESSAGE_LEFT']),
  note: z.string().trim().max(300).optional(),
});

export const GenerateEodInput = z.object({ locationId: Uuid, date: IsoDate.optional() });

// ---------- Dashboards ----------
export const DashboardQuery = z.object({ date: IsoDate.optional(), locationId: Uuid.optional() });
export type DashboardQuery = z.infer<typeof DashboardQuery>;

export const TaDashboard = z.object({
  date: IsoDate,
  kpis: z.object({
    scheduled: z.number(),
    expected: z.number(),
    inside: z.number(),
    interviewing: z.number(),
    completed: z.number(),
    cancelled: z.number(),
    noShow: z.number(),
    pendingCheckout: z.number(),
    overdue: z.number(),
  }),
  byInterviewer: z.array(z.object({ userId: Uuid, name: z.string(), total: z.number(), completed: z.number() })),
  byHour: z.array(z.object({ hour: z.number(), count: z.number() })),
});

export const SecurityDashboard = z.object({
  date: IsoDate,
  kpis: z.object({
    expected: z.number(),
    late: z.number(),
    checkedInToday: z.number(),
    waiting: z.number(),
    interviewing: z.number(),
    awaitingCheckout: z.number(),
    overdue: z.number(),
    inside: z.number(),
    pendingEodItems: z.number(),
  }),
});

export const InterviewerDashboard = z.object({
  date: IsoDate,
  kpis: z.object({ today: z.number(), completed: z.number(), upcoming: z.number(), arrived: z.number(), inProgress: z.number() }),
});

export const AdminDashboard = z.object({
  users: z.object({ active: z.number(), disabled: z.number(), byRole: z.record(z.string(), z.number()) }),
  visits: z.object({ today: z.number(), last30Days: z.number(), insideNow: z.number() }),
  interviews: z.object({ today: z.number(), last30Days: z.number() }),
  notifications: z.object({ failed24h: z.number(), pending: z.number(), sent24h: z.number() }),
  rooms: z.number(),
  recentAudit: z.array(z.object({ action: z.string(), actorName: z.string().nullable(), at: IsoDateTime })),
});

export const ReportQuery = z.object({ from: IsoDate, to: IsoDate, locationId: Uuid.optional() });
export type ReportQuery = z.infer<typeof ReportQuery>;

export const MediaUploadResult = z.object({ id: Uuid, bytes: z.number().int() });
