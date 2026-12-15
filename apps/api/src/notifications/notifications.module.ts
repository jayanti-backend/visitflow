import { Controller, Get, Global, HttpCode, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { InboxQuery } from '@visitflow/contracts';
import { CurrentUser, type Principal } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { EmailChannel, SmsChannel } from './channels.js';
import { NotificationsService } from './notifications.service.js';

/** Every signed-in user has an inbox; it only ever returns their own messages. */
@Controller('me/notifications')
export class InboxController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() me: Principal, @Query(zod(InboxQuery)) q: InboxQuery) {
    return this.notifications.inbox(me.id, q);
  }

  @Post('read-all')
  @HttpCode(204)
  readAll(@CurrentUser() me: Principal) {
    return this.notifications.markRead(me.id, 'all');
  }

  @Post(':id/read')
  @HttpCode(204)
  read(@CurrentUser() me: Principal, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.notifications.markRead(me.id, id);
  }
}

@Global()
@Module({
  controllers: [InboxController],
  providers: [NotificationsService, EmailChannel, SmsChannel],
  exports: [NotificationsService],
})
export class NotificationsModule {}
