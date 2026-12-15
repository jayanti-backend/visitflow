import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { UpsertLocationInput, UpsertPositionInput, UpsertRoomInput } from '@visitflow/contracts';
import { RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { OrgService } from './org.service.js';

const uuid = new ParseUUIDPipe();
const flag = (v?: string) => v === 'true' || v === '1';

/** Reads are open to any signed-in user (pickers in every role's UI); writes need org:manage. */
@Controller()
export class OrgController {
  constructor(private readonly org: OrgService) {}

  @Get('locations')
  locations(@Query('includeInactive') inc?: string) {
    return this.org.listLocations(flag(inc));
  }

  @Post('locations')
  @RequirePermissions('org:manage')
  createLocation(@Body(zod(UpsertLocationInput)) b: UpsertLocationInput) {
    return this.org.createLocation(b);
  }

  @Put('locations/:id')
  @RequirePermissions('org:manage')
  updateLocation(@Param('id', uuid) id: string, @Body(zod(UpsertLocationInput)) b: UpsertLocationInput) {
    return this.org.updateLocation(id, b);
  }

  @Get('rooms')
  rooms(@Query('locationId') locationId?: string, @Query('includeInactive') inc?: string) {
    return this.org.listRooms(locationId || undefined, flag(inc));
  }

  @Post('rooms')
  @RequirePermissions('org:manage')
  createRoom(@Body(zod(UpsertRoomInput)) b: UpsertRoomInput) {
    return this.org.createRoom(b);
  }

  @Put('rooms/:id')
  @RequirePermissions('org:manage')
  updateRoom(@Param('id', uuid) id: string, @Body(zod(UpsertRoomInput)) b: UpsertRoomInput) {
    return this.org.updateRoom(id, b);
  }

  @Get('positions')
  positions(@Query('includeInactive') inc?: string) {
    return this.org.listPositions(flag(inc));
  }

  @Post('positions')
  @RequirePermissions('org:manage')
  createPosition(@Body(zod(UpsertPositionInput)) b: UpsertPositionInput) {
    return this.org.createPosition(b);
  }

  @Put('positions/:id')
  @RequirePermissions('org:manage')
  updatePosition(@Param('id', uuid) id: string, @Body(zod(UpsertPositionInput)) b: UpsertPositionInput) {
    return this.org.updatePosition(id, b);
  }
}

@Global()
@Module({ controllers: [OrgController], providers: [OrgService], exports: [OrgService] })
export class OrgModule {}
