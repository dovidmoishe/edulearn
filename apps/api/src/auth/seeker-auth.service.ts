import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import { createClient } from '@supabase/supabase-js';
import { createPublicKey, randomBytes, verify } from 'crypto';
import type { RedisClientType } from 'redis';
import { supabaseAdmin } from '../../lib/supabase';
import { AuthService } from './auth.service';

const SIGN_IN_DOMAIN = 'edulearn.fun';
const SIGN_IN_URI = 'https://edulearn.fun';
const SIGN_IN_STATEMENT = 'Sign in to EduLearn with your Seeker wallet.';
const CHALLENGE_TTL_SECONDS = 10 * 60;
// Seeker accounts have no email, but Supabase and the user table key on one.
// This domain never receives mail, and the accounts are unsubscribed.
const SEEKER_EMAIL_DOMAIN = 'seeker.edulearn.fun';
// The DER prefix that turns a raw 32-byte Ed25519 key into an SPKI key.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export interface SeekerChallenge {
  domain: string;
  uri: string;
  statement: string;
  version: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

export interface SeekerSignInRequest {
  address: string;
  /** Base64 of the exact message bytes the wallet signed. */
  signedMessage: string;
  /** Base64 of the Ed25519 signature over signedMessage. */
  signature: string;
}

export interface SeekerSession {
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
  isNewUser: boolean;
  needsUsername: boolean;
}

/**
 * Sign In With Solana for Seeker wallets. The app asks for a one-time
 * challenge, the wallet signs it, and the signed message is exchanged here
 * for a Supabase session on an account tied to the wallet address, so the
 * rest of the app authenticates exactly as it does for email users.
 */
@Injectable()
export class SeekerAuthService {
  private readonly logger = new Logger(SeekerAuthService.name);

  constructor(
    private readonly authService: AuthService,
    @Inject('REDIS') private readonly redis: RedisClientType,
  ) {}

  async createChallenge(): Promise<SeekerChallenge> {
    const nonce = randomBytes(16).toString('hex');
    const issuedAt = new Date();
    const expiresAt = new Date(
      issuedAt.getTime() + CHALLENGE_TTL_SECONDS * 1000,
    );
    await this.redis.set(this.nonceKey(nonce), '1', {
      EX: CHALLENGE_TTL_SECONDS,
    });
    return {
      domain: SIGN_IN_DOMAIN,
      uri: SIGN_IN_URI,
      statement: SIGN_IN_STATEMENT,
      version: '1',
      chainId: 'mainnet',
      nonce,
      issuedAt: issuedAt.toISOString(),
      expirationTime: expiresAt.toISOString(),
    };
  }

  async signIn(request: SeekerSignInRequest): Promise<SeekerSession> {
    const { address, message } = await this.verifySignedMessage(request);

    const existing = await this.authService.getSeekerUser(address);

    // An existing account keeps the email it was created with. A new one
    // gets a random placeholder that nobody can predict, so no one can
    // register it in Supabase ahead of the wallet's owner.
    const email = existing?.email ?? this.newPlaceholderEmail();

    if (!existing) {
      const { error } = await supabaseAdmin.auth.admin.createUser({
        email,
        email_confirm: true,
        app_metadata: { provider: 'seeker', wallet_address: address },
      });
      if (error) {
        // Never adopt an auth user this server did not just create.
        this.logger.error(
          `Could not create the Seeker auth user: ${error.message}`,
        );
        throw new UnauthorizedException('Could not sign in with Seeker');
      }
    }

    const session = await this.createSession(email, address, existing?.id);
    let isNewUser = false;
    let needsUsername = existing
      ? existing.hasCompletedProfile === false
      : false;

    if (!existing) {
      await this.authService.createSeekerUser({
        id: session.userId,
        email,
        address,
      });
      isNewUser = true;
      needsUsername = true;
    } else if (existing.id !== session.userId) {
      this.logger.error(
        `Seeker account ${existing.id} does not match auth user ${session.userId}`,
      );
      throw new ConflictException(
        'This Seeker account needs support to sign in',
      );
    } else {
      await this.authService.recordSeekerLogin(existing.id);
    }

    this.logger.log(
      `Seeker sign-in for ${address.slice(0, 4)}…${address.slice(-4)} (${message.length} byte message)`,
    );

    return {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
      isNewUser,
      needsUsername,
    };
  }

  private async verifySignedMessage(
    request: SeekerSignInRequest,
  ): Promise<{ address: string; message: string }> {
    if (
      typeof request?.address !== 'string' ||
      typeof request.signedMessage !== 'string' ||
      typeof request.signature !== 'string'
    ) {
      throw new BadRequestException(
        'address, signedMessage and signature are required',
      );
    }

    let publicKey: Uint8Array;
    try {
      publicKey = new PublicKey(request.address).toBytes();
    } catch {
      throw new BadRequestException('Invalid wallet address');
    }

    const messageBytes = Buffer.from(request.signedMessage, 'base64');
    const signature = Buffer.from(request.signature, 'base64');
    if (signature.length !== 64 || messageBytes.length === 0) {
      throw new UnauthorizedException('Invalid Seeker signature');
    }

    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKey)]),
      format: 'der',
      type: 'spki',
    });
    if (!verify(null, messageBytes, key, signature)) {
      throw new UnauthorizedException('Invalid Seeker signature');
    }

    const message = messageBytes.toString('utf8');
    const fields = parseSignInMessage(message);
    if (
      !fields ||
      fields.domain !== SIGN_IN_DOMAIN ||
      fields.address !== request.address
    ) {
      throw new UnauthorizedException('The signed message is not for EduLearn');
    }
    if (
      fields.expirationTime &&
      Date.parse(fields.expirationTime) < Date.now()
    ) {
      throw new UnauthorizedException('The sign-in request has expired');
    }

    // Each challenge works once.
    const nonceKey = this.nonceKey(fields.nonce ?? '');
    const consumed = fields.nonce ? await this.redis.del(nonceKey) : 0;
    if (!consumed) {
      throw new UnauthorizedException(
        'The sign-in request has expired. Please try again.',
      );
    }

    return { address: request.address, message };
  }

  private async createSession(
    email: string,
    address: string,
    existingUserId?: string,
  ) {
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({
      type: 'magiclink',
      email,
    });
    const tokenHash = data?.properties?.hashed_token;
    if (error || !tokenHash || !data.user) {
      this.logger.error(
        `Could not create a Seeker session link: ${error?.message ?? 'no token'}`,
      );
      throw new UnauthorizedException('Could not sign in with Seeker');
    }

    // Only issue a session for the auth user this server made for this
    // wallet: app_metadata can only be set with the service role key.
    const appMetadata = (data.user.app_metadata ?? {}) as Record<
      string,
      unknown
    >;
    const ownsWallet = existingUserId
      ? data.user.id === existingUserId
      : appMetadata.provider === 'seeker' &&
        appMetadata.wallet_address === address;
    if (!ownsWallet) {
      this.logger.error(
        `Seeker auth user ${data.user.id} is not the one created for this wallet`,
      );
      throw new UnauthorizedException('Could not sign in with Seeker');
    }

    // A throwaway client, so the shared admin client never holds a user session.
    const client = createClient(
      process.env.SUPABASE_URL as string,
      process.env.SUPABASE_SERVICE_ROLE_KEY as string,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      },
    );
    const { data: verified, error: verifyError } = await client.auth.verifyOtp({
      type: 'magiclink',
      token_hash: tokenHash,
    });
    const session = verified?.session;
    if (verifyError || !session) {
      this.logger.error(
        `Could not exchange the Seeker session link: ${verifyError?.message ?? 'no session'}`,
      );
      throw new UnauthorizedException('Could not sign in with Seeker');
    }

    return {
      userId: data.user.id,
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresAt: session.expires_at,
    };
  }

  private newPlaceholderEmail(): string {
    return `${randomBytes(16).toString('hex')}@${SEEKER_EMAIL_DOMAIN}`;
  }

  private nonceKey(nonce: string): string {
    return `seeker:siws:nonce:${nonce}`;
  }
}

interface SignInMessageFields {
  domain: string;
  address: string;
  nonce?: string;
  expirationTime?: string;
}

/** Reads the fields we check from a Sign In With Solana message. */
export function parseSignInMessage(
  message: string,
): SignInMessageFields | null {
  const lines = message.split('\n');
  const header = /^(.+) wants you to sign in with your Solana account:$/.exec(
    lines[0] ?? '',
  );
  const address = lines[1]?.trim();
  if (!header || !address) return null;

  const field = (name: string) => {
    const prefix = `${name}: `;
    const line = lines.find((candidate) => candidate.startsWith(prefix));
    return line?.slice(prefix.length).trim();
  };

  return {
    domain: header[1].trim(),
    address,
    nonce: field('Nonce'),
    expirationTime: field('Expiration Time'),
  };
}
