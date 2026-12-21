import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';
import type {
  RealtimeEventName,
  RealtimeEventPayloadMap,
} from './realtime.types';

@Injectable()
export class RealtimePublisherService {
  private server: Server | null = null;

  bindServer(server: Server): void {
    this.server = server;
  }

  publishToCommunityRoom<EventName extends RealtimeEventName>(
    communityId: string,
    eventName: EventName,
    payload: RealtimeEventPayloadMap[EventName],
  ): void {
    this.server
      ?.to(this.getCommunityRoomName(communityId))
      .emit(eventName, payload);
  }

  /** Takes a removed member's open sockets out of the community's room. */
  async removeUserFromCommunityRoom(
    communityId: string,
    userId: string,
  ): Promise<void> {
    if (!this.server) return;
    const roomName = this.getCommunityRoomName(communityId);
    const sockets = await this.server.in(roomName).fetchSockets();
    for (const socket of sockets) {
      if ((socket.data as { userId?: string }).userId === userId) {
        socket.leave(roomName);
      }
    }
  }

  getCommunityRoomName(communityId: string): string {
    return `community:${communityId}`;
  }
}
