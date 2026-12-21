import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminApiKeyGuard } from 'src/auth/guards/admin-api-key.guard';
import { Throttle } from '@nestjs/throttler';
import { ResendService } from './resend.service';

@Throttle({ default: { limit: 8, ttl: 60_000 } })
@Controller('resend')
export class ResendController {
  constructor(private readonly resendService: ResendService) {}

  @Get('add-users')
  @UseGuards(AdminApiKeyGuard)
  async addUsersToContactList() {
    return await this.resendService.addAllUsersToResendContactList();
  }

  @Get('users-not-in-contacts')
  @UseGuards(AdminApiKeyGuard)
  async getUsersNotInContacts() {
    return await this.resendService.getUsersNotInResendContacts();
  }

  @Get('unsubscribe/status')
  async getUnsubscribeStatus(@Query('token') token?: string) {
    return await this.resendService.getUnsubscribeStatus(token);
  }

  @Post('unsubscribe')
  async unsubscribe(@Body() body: { token?: string }) {
    return await this.resendService.unsubscribe(body?.token);
  }
}
