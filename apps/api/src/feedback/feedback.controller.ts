import {
  Controller,
  Post,
  Get,
  Put,
  Body,
  Param,
  UseGuards,
  Request,
} from '@nestjs/common';
import { FeedbackService } from './feedback.service';
import {
  CreateFeedbackDto,
  UpdateFeedbackStatusDto,
} from './dto/create-feedback.dto';
import { AdminApiKeyGuard } from '../auth/guards/admin-api-key.guard';
import { FlexibleAuthGuard } from '../auth/guards/flexible-auth.guard';
import {
  getAuthenticatedUserId,
  verifyUserAuthorization,
} from '../common/helpers/authorization.helper';

@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Post()
  @UseGuards(FlexibleAuthGuard)
  async createFeedback(
    @Request() req: { user: Record<string, unknown> },
    @Body() createFeedbackDto: CreateFeedbackDto,
  ) {
    // Feedback is filed under the caller, never a user named in the body.
    const userId =
      req.user.role === 'marketplace'
        ? createFeedbackDto.userId
        : getAuthenticatedUserId(req.user);
    return await this.feedbackService.createFeedback({
      ...createFeedbackDto,
      userId,
    });
  }

  @Get()
  @UseGuards(AdminApiKeyGuard)
  async getAllFeedback() {
    return await this.feedbackService.getAllFeedback();
  }

  @Get('user/:userId')
  @UseGuards(FlexibleAuthGuard)
  async getUserFeedback(
    @Request() req: { user: Record<string, unknown> },
    @Param('userId') userId: string,
  ) {
    await verifyUserAuthorization(req.user, userId, 'viewing feedback');
    return await this.feedbackService.getUserFeedback(userId);
  }

  @Put(':id/status')
  @UseGuards(AdminApiKeyGuard)
  async updateFeedbackStatus(
    @Request() req,
    @Param('id') id: string,
    @Body() updateStatusDto: UpdateFeedbackStatusDto,
  ) {
    const reviewerId = req.user?.sub || 'admin';
    return await this.feedbackService.updateFeedbackStatus(
      id,
      updateStatusDto,
      reviewerId,
    );
  }
}
