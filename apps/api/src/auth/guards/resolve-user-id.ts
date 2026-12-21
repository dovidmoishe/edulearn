import { eq, sql } from 'drizzle-orm';
import db from '../../../drizzle';
import { user } from '../../../lib/db/schema';

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 5000;
const cache = new Map<string, { id: string; expiresAt: number }>();

export interface AuthTokenPayload {
  sub?: string;
  email?: string;
  /** The Supabase auth user id, when it differs from the account id. */
  auth_sub?: string;
  [claim: string]: unknown;
}

/**
 * Points the token at the user's EduLearn account. Accounts are keyed by the
 * Supabase auth id, but email sign-ups created between May and December 2026
 * got a random id instead. For those, the account is found by the token's
 * email, which Supabase verified at sign-in, and `sub` is rewritten to the
 * account id so every ownership check compares like with like. The original
 * Supabase id stays in `auth_sub`.
 */
export async function resolveAccountId(
  payload: AuthTokenPayload,
): Promise<void> {
  const authId = payload.sub;
  if (!authId) return;

  const cached = cache.get(authId);
  if (cached && cached.expiresAt > Date.now()) {
    applyAccountId(payload, authId, cached.id);
    return;
  }

  const [byId] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, authId))
    .limit(1);

  let accountId = byId?.id;
  if (!accountId && payload.email) {
    const [byEmail] = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`lower(${user.email}) = ${payload.email.toLowerCase()}`)
      .limit(1);
    accountId = byEmail?.id;
  }

  // New users have no account yet; leave the token as it is.
  if (!accountId) return;

  if (cache.size >= CACHE_MAX_ENTRIES) cache.clear();
  cache.set(authId, { id: accountId, expiresAt: Date.now() + CACHE_TTL_MS });
  applyAccountId(payload, authId, accountId);
}

function applyAccountId(
  payload: AuthTokenPayload,
  authId: string,
  accountId: string,
) {
  if (accountId === authId) return;
  payload.auth_sub = authId;
  payload.sub = accountId;
}

/** The Supabase auth user id behind a verified token. */
export function getAuthUserId(payload: AuthTokenPayload): string | undefined {
  return payload.auth_sub ?? payload.sub;
}

/** Forgets cached lookups, e.g. after an account is created or deleted. */
export function forgetAccountId(authId: string): void {
  cache.delete(authId);
}
