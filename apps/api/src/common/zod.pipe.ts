import { type PipeTransform } from '@nestjs/common';
import type { z } from 'zod';

/** Validates and transforms input with a shared @visitflow/contracts schema. ZodError is mapped by the error filter. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    return this.schema.parse(value ?? {});
  }
}

export const zod = <T extends z.ZodType>(schema: T) => new ZodPipe(schema);
