import { Controller, Get, Inject, Module } from '@nestjs/common';
import type { Location } from '@visitflow/contracts';
import { type Database, locations } from '@visitflow/db';
import { asc, eq } from 'drizzle-orm';
import { DB } from '../infra/infra.module.js';

/** M0: read-only locations (needed for user home location). Rooms/positions CRUD arrive in M1. */
@Controller('locations')
export class LocationsController {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Any signed-in user may list active sites. */
  @Get()
  async list(): Promise<Location[]> {
    const rows = await this.db.select().from(locations).where(eq(locations.isActive, true)).orderBy(asc(locations.name));
    return rows.map((l) => ({ id: l.id, name: l.name, timezone: l.timezone, address: l.address, isActive: l.isActive }));
  }
}

@Module({ controllers: [LocationsController] })
export class OrgModule {}
