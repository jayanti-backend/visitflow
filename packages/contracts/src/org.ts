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
