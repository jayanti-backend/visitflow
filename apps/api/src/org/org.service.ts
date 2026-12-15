import { Inject, Injectable } from '@nestjs/common';
import type { Location, Position, Room, UpsertLocationInput, UpsertPositionInput, UpsertRoomInput } from '@visitflow/contracts';
import { type Database, locations, positions, rooms } from '@visitflow/db';
import { localDate } from '@visitflow/domain';
import { and, asc, eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { NotFound, Unprocessable } from '../common/errors.js';
import { DB } from '../infra/infra.module.js';

const loc = (l: typeof locations.$inferSelect): Location => ({ id: l.id, name: l.name, timezone: l.timezone, address: l.address, isActive: l.isActive });
const room = (r: typeof rooms.$inferSelect): Room => ({ id: r.id, locationId: r.locationId, name: r.name, floor: r.floor, capacity: r.capacity, isActive: r.isActive });
const pos = (p: typeof positions.$inferSelect): Position => ({ id: p.id, title: p.title, department: p.department, isActive: p.isActive });

function assertTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    throw Unprocessable('INVALID_TIMEZONE', `Unknown timezone: ${tz}`);
  }
}

@Injectable()
export class OrgService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ---- locations ----
  async listLocations(includeInactive = false): Promise<Location[]> {
    const rows = await this.db
      .select()
      .from(locations)
      .where(includeInactive ? undefined : eq(locations.isActive, true))
      .orderBy(asc(locations.name));
    return rows.map(loc);
  }

  async getLocation(id: string): Promise<Location> {
    const [l] = await this.db.select().from(locations).where(eq(locations.id, id));
    if (!l) throw NotFound('Location');
    return loc(l);
  }

  /** Location to use when the caller does not specify one: user's home location, else the first active one. */
  async resolveLocation(locationId: string | undefined | null, homeLocationId: string | null): Promise<Location> {
    if (locationId) return this.getLocation(locationId);
    if (homeLocationId) return this.getLocation(homeLocationId);
    const [first] = await this.listLocations();
    if (!first) throw NotFound('Location');
    return first;
  }

  /** Business date for a location ("today" in its timezone) unless one is given. */
  businessDate(l: Location, date?: string): string {
    return date ?? localDate(new Date(), l.timezone);
  }

  async createLocation(input: UpsertLocationInput): Promise<Location> {
    assertTimezone(input.timezone);
    return this.db.transaction(async (tx) => {
      const [l] = await tx.insert(locations).values({ ...input, address: input.address ?? null }).returning();
      await this.audit.record(tx, { action: 'location.create', entityType: 'location', entityId: l!.id, after: l });
      return loc(l!);
    });
  }

  async updateLocation(id: string, input: UpsertLocationInput): Promise<Location> {
    assertTimezone(input.timezone);
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(locations).where(eq(locations.id, id)).for('update');
      if (!before) throw NotFound('Location');
      const [l] = await tx.update(locations).set({ ...input, address: input.address ?? null }).where(eq(locations.id, id)).returning();
      await this.audit.record(tx, { action: 'location.update', entityType: 'location', entityId: id, before, after: l });
      return loc(l!);
    });
  }

  // ---- rooms ----
  async listRooms(locationId?: string, includeInactive = false): Promise<Room[]> {
    const where = [locationId ? eq(rooms.locationId, locationId) : undefined, includeInactive ? undefined : eq(rooms.isActive, true)];
    const rows = await this.db
      .select()
      .from(rooms)
      .where(and(...where))
      .orderBy(asc(rooms.name));
    return rows.map(room);
  }

  async createRoom(input: UpsertRoomInput): Promise<Room> {
    return this.db.transaction(async (tx) => {
      const [r] = await tx.insert(rooms).values({ ...input, floor: input.floor ?? null, capacity: input.capacity ?? null }).returning();
      await this.audit.record(tx, { action: 'room.create', entityType: 'room', entityId: r!.id, after: r });
      return room(r!);
    });
  }

  async updateRoom(id: string, input: UpsertRoomInput): Promise<Room> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(rooms).where(eq(rooms.id, id)).for('update');
      if (!before) throw NotFound('Room');
      const [r] = await tx
        .update(rooms)
        .set({ ...input, floor: input.floor ?? null, capacity: input.capacity ?? null })
        .where(eq(rooms.id, id))
        .returning();
      await this.audit.record(tx, { action: 'room.update', entityType: 'room', entityId: id, before, after: r });
      return room(r!);
    });
  }

  // ---- positions ----
  async listPositions(includeInactive = false): Promise<Position[]> {
    const rows = await this.db
      .select()
      .from(positions)
      .where(includeInactive ? undefined : eq(positions.isActive, true))
      .orderBy(asc(positions.title));
    return rows.map(pos);
  }

  async createPosition(input: UpsertPositionInput): Promise<Position> {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.insert(positions).values({ ...input, department: input.department ?? null }).returning();
      await this.audit.record(tx, { action: 'position.create', entityType: 'position', entityId: p!.id, after: p });
      return pos(p!);
    });
  }

  async updatePosition(id: string, input: UpsertPositionInput): Promise<Position> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(positions).where(eq(positions.id, id)).for('update');
      if (!before) throw NotFound('Position');
      const [p] = await tx.update(positions).set({ ...input, department: input.department ?? null }).where(eq(positions.id, id)).returning();
      await this.audit.record(tx, { action: 'position.update', entityType: 'position', entityId: id, before, after: p });
      return pos(p!);
    });
  }
}
