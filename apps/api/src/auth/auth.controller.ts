import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
  UseGuards,
  Request,
  HttpCode,
  Req,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import {
  SeekerAuthService,
  type SeekerSignInRequest,
} from './seeker-auth.service';
import { signUpDetails } from 'types/auth';
import { FlexibleAuthGuard } from './guards/flexible-auth.guard';
import {
  verifyUserAuthorization,
  verifyUserEmail,
} from '../common/helpers/authorization.helper';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { getAuthUserId, type AuthTokenPayload } from './guards/resolve-user-id';

type AuthedRequest = {
  user: AuthTokenPayload & {
    role?: string;
    app_metadata?: { provider?: string };
  };
};
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { UserResponse } from './auth.service';
import type { FastifyRequest } from 'fastify';
import { parseProfileImageMultipart } from '../common/helpers/multipart-image.helper';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly seekerAuthService: SeekerAuthService,
  ) {}

  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('check-availability')
  async checkAvailability(@Body() body: { email?: string; username?: string }) {
    const email = body.email?.trim() || undefined;
    const username = body.username?.trim() || undefined;

    if (!email && !username) {
      throw new BadRequestException('Either email or username is required');
    }

    const result = await this.authService.checkUserAvailability(
      email,
      username,
    );
    return result;
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('signup')
  @UseGuards(JwtAuthGuard)
  async signUp(@Request() req: AuthedRequest, @Body() data: signUpDetails) {
    // The account is keyed to the signed-in Supabase user, never to an id or
    // email from the body.
    const authUser = req.user;
    const id = getAuthUserId(authUser);
    if (!id || !authUser.email) {
      throw new UnauthorizedException('Sign in with your email first');
    }
    const result = (await this.authService.createUser({
      ...data,
      id,
      email: authUser.email,
    })) as unknown as UserResponse;
    if (result instanceof Error) {
      throw new BadRequestException(result.message);
    }
    return result;
  }
  @Get('email/:email')
  @UseGuards(FlexibleAuthGuard)
  async getUserByEmail(
    @Request() req: AuthedRequest,
    @Param('email') email: string,
  ): Promise<UserResponse> {
    // Profiles hold private fields (credits, wallet address, email), so each
    // user can only read their own. The admin app uses the marketplace key.
    if (
      req.user.role !== 'marketplace' &&
      email.toLowerCase() !== (req.user.email ?? '').toLowerCase()
    ) {
      throw new ForbiddenException('You can only read your own profile');
    }
    const user = (await this.authService.getUserByEmail(email)) as UserResponse;
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  @SkipThrottle()
  @HttpCode(200)
  @Post('init')
  @UseGuards(JwtAuthGuard)
  async initializeSession(@Request() req): Promise<UserResponse> {
    try {
      return await this.authService.initializeUserSession(
        req.user,
        req.headers?.['x-timezone'],
      );
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new BadRequestException(
        error.message || 'Failed to initialize user',
      );
    }
  }

  @Get('id/:id')
  @UseGuards(FlexibleAuthGuard)
  async getUserById(@Request() req: AuthedRequest, @Param('id') id: string) {
    const user = await this.authService.getUserById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    // Any signed-in user can look up any id. The account's own holder and
    // the admin key see the whole record without its secrets; everyone else
    // sees the public profile.
    if (req.user?.role === 'marketplace' || req.user?.sub === user.id) {
      const ownUser: Partial<typeof user> = { ...user };
      delete ownUser.encryptedPrivateKey;
      delete ownUser.expoPushToken;
      return ownUser;
    }
    return {
      id: user.id,
      name: user.name,
      username: user.username,
      profilePictureURL: user.profilePictureURL,
      learning: user.learning,
      level: user.level,
      xp: user.xp,
      streak: user.streak,
      verified: user.verified,
      quizCompleted: user.quizCompleted,
      address: user.address,
    };
  }

  @Put('edit')
  @UseGuards(FlexibleAuthGuard)
  async editUser(
    @Request() req,
    @Body()
    body: {
      name: string;
      email: string;
      username: string;
      learning: string;
    },
  ) {
    const { name, email, username, learning } = body;

    if (!name || !email) {
      throw new BadRequestException('Name and email are required');
    }

    const authenticatedEmail = await verifyUserEmail(req.user);
    if (email !== authenticatedEmail) {
      throw new ForbiddenException('You can only edit your own profile');
    }

    const updatedUser = await this.authService.editUser({
      name,
      email,
      username,
      learning,
    });

    if (!updatedUser) {
      throw new BadRequestException('User not found or update failed');
    }

    return updatedUser;
  }

  @HttpCode(200)
  @Post('profile-picture/upload')
  @UseGuards(FlexibleAuthGuard)
  async uploadProfilePicture(@Req() req: FastifyRequest) {
    const email = await verifyUserEmail(req['user']);
    const { buffer } = await parseProfileImageMultipart(req);
    return await this.authService.uploadUserProfilePicture(email, buffer);
  }

  @Post('referral')
  @UseGuards(FlexibleAuthGuard)
  async incrementReferral(@Query('code') code: string) {
    if (!code) throw new BadRequestException('Referral code is required');
    const name = await this.authService.incrementReferralCount(code);
    if (!name) throw new NotFoundException('Referral code not found');
    return { referrer: name };
  }

  @Get('leaderboard')
  @UseGuards(FlexibleAuthGuard)
  async getLeaderboard(@Request() req: AuthedRequest) {
    try {
      const users = await this.authService.getAllUsersAndXP({
        includeEmail: req.user?.role === 'marketplace',
      });
      return { users };
    } catch (error) {
      throw new BadRequestException('Failed to fetch leaderboard');
    }
  }

  @Get('weekly-leaderboard')
  @UseGuards(FlexibleAuthGuard)
  async getWeeklyLeaderboard(@Query('week') week?: string) {
    try {
      const weekStart = week ? new Date(week) : undefined;
      return this.authService.getWeeklyLeaderboard(weekStart);
    } catch (error) {
      throw new BadRequestException('Failed to fetch weekly leaderboard');
    }
  }

  @Put('expo-push-token')
  @UseGuards(JwtAuthGuard)
  async updateExpoPushToken(
    @Request() req,
    @Body() body: { expoPushToken: string; userId: string },
  ) {
    await verifyUserAuthorization(
      req.user,
      body.userId,
      'updating expo push token',
    );
    if (!body.expoPushToken)
      throw new BadRequestException('Expo push token is required');
    return await this.authService.updateUserExpoPushToken(
      body.userId,
      body.expoPushToken,
    );
  }
  @Put('streak/:userId')
  @UseGuards(FlexibleAuthGuard)
  async updateStreak(
    @Request() req,
    @Param('userId') userId: string,
    @Body() body: { streak: number },
  ) {
    if (!userId) throw new BadRequestException('User ID is required');
    if (body.streak === undefined)
      throw new BadRequestException('Streak value is required');

    await verifyUserAuthorization(req.user, userId, 'updating streak');

    try {
      const newStreak = await this.authService.updateUserStreak(
        userId,
        req.headers?.['x-timezone'],
      );
      return { streak: newStreak };
    } catch (error) {
      throw new NotFoundException(error.message);
    }
  }

  @Put('level/:userId')
  @UseGuards(FlexibleAuthGuard)
  async setLevel(
    @Request() req,
    @Param('userId') userId: string,
    @Body()
    body: {
      level: 'novice' | 'beginner' | 'intermediate' | 'advanced' | 'expert';
    },
  ) {
    if (!userId) throw new BadRequestException('User ID is required');
    if (!body.level) throw new BadRequestException('Level is required');

    const validLevels = [
      'novice',
      'beginner',
      'intermediate',
      'advanced',
      'expert',
    ];
    if (!validLevels.includes(body.level)) {
      throw new BadRequestException(
        `Level must be one of: ${validLevels.join(', ')}`,
      );
    }

    await verifyUserAuthorization(req.user, userId, 'setting level');

    try {
      const newLevel = await this.authService.setUserLevel(userId, body.level);
      return { level: newLevel };
    } catch (error) {
      throw new NotFoundException(error.message);
    }
  }

  @Get('search')
  @UseGuards(FlexibleAuthGuard)
  async searchUsers(
    @Request() req: AuthedRequest,
    @Query('username') username: string,
    @Query('limit') limit?: number,
  ) {
    if (!username) {
      throw new BadRequestException('Username query parameter is required');
    }

    const limitValue = limit ? parseInt(limit.toString(), 10) : 10;

    return this.authService.searchUsersByUsername(username, limitValue, {
      includeEmail: req.user?.role === 'marketplace',
    });
  }

  @Delete('user/:userId')
  @UseGuards(FlexibleAuthGuard)
  async deleteUser(
    @Request() req: AuthedRequest,
    @Param('userId') userId: string,
    @Query('supabaseUserId') supabaseUserId: string,
  ) {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    await verifyUserAuthorization(req.user, userId, 'deleting account');

    // Delete the caller's own sign-in, never one named in the query string.
    // Only the admin app (marketplace key) may name it.
    const authUserId =
      req.user.role === 'marketplace'
        ? supabaseUserId
        : getAuthUserId(req.user);

    try {
      const result = await this.authService.deleteUserDataAsync(
        userId,
        authUserId as string,
      );
      return result;
    } catch (error) {
      if (error.message.includes('not found')) {
        throw new NotFoundException(error.message);
      }
      throw new BadRequestException('Failed to initiate user deletion');
    }
  }

  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('seeker/challenge')
  async createSeekerChallenge() {
    return this.seekerAuthService.createChallenge();
  }

  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('seeker/sign-in')
  async signInWithSeeker(@Body() body: SeekerSignInRequest) {
    return this.seekerAuthService.signIn(body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('oauth/callback')
  @UseGuards(JwtAuthGuard)
  async handleOAuthCallback(
    @Request() req: AuthedRequest,
    @Body() body: { name?: string },
  ) {
    // Identity comes from the verified token, not the body.
    const authUser = req.user;
    const id = getAuthUserId(authUser);
    // Only labels the account; a user who first signed up by email keeps
    // "email" as their primary provider.
    const provider =
      authUser.app_metadata?.provider === 'apple' ? 'apple' : 'google';
    if (!id || !authUser.email) {
      throw new UnauthorizedException('Sign in first');
    }

    const result = await this.authService.handleOAuthUser({
      id,
      email: authUser.email,
      name: body?.name || '',
      provider,
      providerId: id,
    });

    // Older app versions only read these two fields.
    return {
      isNewUser: result.isNewUser,
      needsUsername: result.needsUsername,
      message: result.isNewUser
        ? 'Account created successfully'
        : 'Logged in successfully',
    };
  }

  @Put('complete-profile')
  @UseGuards(FlexibleAuthGuard)
  async completeProfile(
    @Request() req,
    @Body() body: { userId: string; username: string },
  ) {
    if (!body.userId || !body.username) {
      throw new BadRequestException('User ID and username are required');
    }

    await verifyUserAuthorization(req.user, body.userId, 'completing profile');

    const updatedUser = await this.authService.updateUsername(
      body.userId,
      body.username,
    );

    if (!updatedUser) {
      throw new NotFoundException('User not found');
    }

    return { success: true, user: updatedUser };
  }
}
