import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import * as jwt from 'jsonwebtoken';
import {
  resolveAccountId,
  type AuthTokenPayload,
} from 'src/auth/guards/resolve-user-id';
import { RedisService } from '../redis/redis.service';
import { CommunityService } from '../community/community.service';
import { RealtimePublisherService } from './realtime.publisher';
import type { RealtimeSubscription } from './realtime.types';
import { displayNameFromJwtClaims } from '../common/helpers/jwt-display.helper';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  username?: string;
}

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
  namespace: '/socket',
})
@Injectable()
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly redisService: RedisService,
    @Inject(forwardRef(() => CommunityService))
    private readonly communityService: CommunityService,
    private readonly publisher: RealtimePublisherService,
  ) {}

  afterInit(server: Server): void {
    this.publisher.bindServer(server);
  }

  async handleConnection(client: AuthenticatedSocket) {
    try {
      const token =
        client.handshake.auth?.token ||
        client.handshake.headers?.authorization?.split(' ')[1];

      if (!token) {
        this.logger.warn(`Client ${client.id} rejected: No token provided`);
        client.disconnect();
        return;
      }

      const jwtSecret = process.env.SUPABASE_JWT_SECRET;
      if (!jwtSecret) {
        this.logger.error('SUPABASE_JWT_SECRET is not configured');
        client.disconnect();
        return;
      }

      const verified = jwt.verify(token, jwtSecret);
      const payload: AuthTokenPayload | null =
        typeof verified === 'string' ? null : verified;
      if (!payload?.sub) {
        this.logger.warn(`Client ${client.id} rejected: Invalid token`);
        client.disconnect();
        return;
      }

      await resolveAccountId(payload);
      const userId = payload.sub;
      client.userId = userId;
      (client.data as { userId?: string }).userId = userId;
      this.disconnectWhenTokenExpires(client, payload.exp);
      const resolvedName = await this.communityService
        .getDisplayNameForSocket(userId)
        .catch(() => null);
      client.username =
        resolvedName ?? displayNameFromJwtClaims(payload) ?? 'User';

      await this.redisService.addOnlineUser(userId);
      const onlineCount = await this.redisService.getOnlineUsersCount();

      client.emit('realtime.connected', {
        userId,
        username: client.username,
        onlineUsers: onlineCount,
      });
    } catch (error) {
      this.logger.error(`Connection error for client ${client.id}:`, error);
      client.disconnect();
    }
  }

  // A socket stays authorised only as long as the token it connected with.
  // The app reconnects with a fresh token when the server drops it.
  private disconnectWhenTokenExpires(
    client: AuthenticatedSocket,
    exp: unknown,
  ) {
    if (typeof exp !== 'number') return;
    const msUntilExpiry = exp * 1000 - Date.now();
    // setTimeout overflows past ~24.8 days; Supabase tokens last an hour.
    const delay = Math.min(Math.max(msUntilExpiry, 0), 2 ** 31 - 1);
    const timer = setTimeout(() => {
      this.logger.log(`Client ${client.id} token expired; disconnecting`);
      client.disconnect(true);
    }, delay);
    timer.unref?.();
    client.once('disconnect', () => clearTimeout(timer));
  }

  async handleDisconnect(client: AuthenticatedSocket) {
    if (!client.userId) return;

    try {
      const communityIds = await this.redisService.getUserRooms(client.userId);
      await this.redisService.cleanupUserPresence(client.userId);

      for (const communityId of communityIds) {
        const roomStats = await this.redisService.getRoomStats(communityId);
        this.publisher.publishToCommunityRoom(
          communityId,
          'community.room.user_left',
          {
            communityId,
            userId: client.userId,
            username: client.username,
            timestamp: new Date().toISOString(),
            onlineCount: roomStats.onlineCount,
            onlineUsers: roomStats.onlineUsers,
          },
        );
      }
    } catch (error) {
      this.logger.error(`Disconnect error for client ${client.id}:`, error);
    }
  }

  @SubscribeMessage('subscribe')
  async handleSubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() subscription: RealtimeSubscription,
  ) {
    if (!client.userId) {
      return this.subscriptionError(client, subscription, 'Unauthorized');
    }

    if (subscription?.channel !== 'community.room' || !subscription.id) {
      return this.subscriptionError(
        client,
        subscription,
        'Unsupported subscription',
      );
    }

    const communityId = subscription.id;
    const isMember = await this.communityService.isUserMember(
      client.userId,
      communityId,
    );

    if (!isMember) {
      return this.subscriptionError(
        client,
        subscription,
        'You are not a member of this community',
      );
    }

    const roomName = this.publisher.getCommunityRoomName(communityId);
    client.join(roomName);
    await this.redisService.addUserToRoom(communityId, client.userId);
    const roomStats = await this.redisService.getRoomStats(communityId);

    client.emit('subscription.ready', {
      subscription,
      onlineUsers: roomStats.onlineUsers,
      onlineCount: roomStats.onlineCount,
    });

    this.publisher.publishToCommunityRoom(
      communityId,
      'community.room.user_joined',
      {
        communityId,
        userId: client.userId,
        username: client.username,
        timestamp: new Date().toISOString(),
        onlineCount: roomStats.onlineCount,
        onlineUsers: roomStats.onlineUsers,
      },
    );

    return { success: true, roomStats };
  }

  @SubscribeMessage('unsubscribe')
  async handleUnsubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() subscription: RealtimeSubscription,
  ) {
    if (!client.userId) {
      return this.subscriptionError(client, subscription, 'Unauthorized');
    }

    if (subscription?.channel !== 'community.room' || !subscription.id) {
      return this.subscriptionError(
        client,
        subscription,
        'Unsupported subscription',
      );
    }

    const communityId = subscription.id;
    const roomName = this.publisher.getCommunityRoomName(communityId);
    client.leave(roomName);
    await this.redisService.removeUserFromRoom(communityId, client.userId);
    await this.redisService.clearTyping(communityId, client.userId);
    const roomStats = await this.redisService.getRoomStats(communityId);

    this.publisher.publishToCommunityRoom(
      communityId,
      'community.room.user_left',
      {
        communityId,
        userId: client.userId,
        username: client.username,
        timestamp: new Date().toISOString(),
        onlineCount: roomStats.onlineCount,
        onlineUsers: roomStats.onlineUsers,
      },
    );

    return { success: true };
  }

  private subscriptionError(
    client: AuthenticatedSocket,
    subscription: RealtimeSubscription | undefined,
    error: string,
  ) {
    client.emit('subscription.error', { subscription, error });
    return { error };
  }
}
