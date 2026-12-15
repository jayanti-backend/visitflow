import { z } from 'zod';
import { Uuid } from './common.js';

export const Location = z.object({
  id: Uuid,
  name: z.string(),
  timezone: z.string(),
  address: z.string().nullable(),
  isActive: z.boolean(),
});
export type Location = z.infer<typeof Location>;

export const UpsertLocationInput = z.object({
  name: z.string().trim().min(2).max(100),
  timezone: z.string().trim().min(3).max(64),
  address: z.string().trim().max(300).nullish(),
  isActive: z.boolean().default(true),
});
export type UpsertLocationInput = z.infer<typeof UpsertLocationInput>;

export const Room = z.object({
  id: Uuid,
  locationId: Uuid,
  name: z.string(),
  floor: z.string().nullable(),
  capacity: z.number().int().nullable(),
  isActive: z.boolean(),
});
export type Room = z.infer<typeof Room>;

export const UpsertRoomInput = z.object({
  locationId: Uuid,
  name: z.string().trim().min(1).max(60),
  floor: z.string().trim().max(30).nullish(),
  capacity: z.number().int().min(1).max(500).nullish(),
  isActive: z.boolean().default(true),
});
export type UpsertRoomInput = z.infer<typeof UpsertRoomInput>;

export const Position = z.object({
  id: Uuid,
  title: z.string(),
  department: z.string().nullable(),
  isActive: z.boolean(),
});
export type Position = z.infer<typeof Position>;

export const UpsertPositionInput = z.object({
  title: z.string().trim().min(2).max(120),
  department: z.string().trim().max(80).nullish(),
  isActive: z.boolean().default(true),
});
export type UpsertPositionInput = z.infer<typeof UpsertPositionInput>;
