import { Module } from '@nestjs/common';
import { FulfillmentModule } from '../fulfillment/fulfillment.module';
import { InvitationsService } from './invitations.service';
import { InvitationsAdminController } from './invitations-admin.controller';

@Module({
  imports: [FulfillmentModule],
  controllers: [InvitationsAdminController],
  providers: [InvitationsService],
  exports: [InvitationsService],
})
export class InvitationsModule {}
