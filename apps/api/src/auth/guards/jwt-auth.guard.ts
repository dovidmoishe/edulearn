import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import * as jwt from 'jsonwebtoken';
import { resolveAccountId, type AuthTokenPayload } from './resolve-user-id';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException('JWT token is missing');
    }

    let payload: AuthTokenPayload;
    try {
      const jwtSecret = process.env.SUPABASE_JWT_SECRET;
      if (!jwtSecret) {
        console.warn(
          'WARNING: SUPABASE_JWT_SECRET environment variable is not set.',
        );
        throw new UnauthorizedException('JWT authentication is misconfigured');
      }

      payload = jwt.verify(token, jwtSecret) as AuthTokenPayload;
    } catch (error) {
      console.error('JWT validation error:', error.message);
      throw new UnauthorizedException('Invalid authentication token');
    }

    // The public anon key is signed with the same secret but names no user.
    if (typeof payload?.sub !== 'string' || !payload.sub) {
      throw new UnauthorizedException('Invalid authentication token');
    }

    // Outside the try: a database error is a server error, not a bad token,
    // and must not make the app sign the user out.
    await resolveAccountId(payload);
    request['user'] = payload;
    return true;
  }

  private extractTokenFromHeader(request: FastifyRequest): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
