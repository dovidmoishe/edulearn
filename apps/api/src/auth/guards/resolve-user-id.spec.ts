const rows: { id: string; email: string }[] = [];
let lastQuery: 'id' | 'email' = 'id';

jest.mock('../../../drizzle', () => {
  const chain = {
    from: () => chain,
    where: (condition: { kind: 'id' | 'email'; value: string }) => {
      lastQuery = condition.kind;
      return {
        limit: () =>
          Promise.resolve(
            rows
              .filter((row) =>
                condition.kind === 'id'
                  ? row.id === condition.value
                  : row.email.toLowerCase() === condition.value,
              )
              .map(({ id }) => ({ id })),
          ),
      };
    },
  };
  return { __esModule: true, default: { select: () => chain } };
});
jest.mock('drizzle-orm', () => ({
  eq: (_column: unknown, value: string) => ({ kind: 'id', value }),
  sql: (_strings: TemplateStringsArray, _column: unknown, value: string) => ({
    kind: 'email',
    value,
  }),
}));
jest.mock('../../../lib/db/schema', () => ({
  user: { id: 'id', email: 'email' },
}));

import {
  getAuthUserId,
  resolveAccountId,
  type AuthTokenPayload,
} from './resolve-user-id';

describe('resolveAccountId', () => {
  beforeEach(() => {
    rows.length = 0;
  });

  it('keeps the token when the account uses the Supabase id', async () => {
    rows.push({ id: 'auth-1', email: 'ada@example.com' });
    const payload: AuthTokenPayload = {
      sub: 'auth-1',
      email: 'ada@example.com',
    };

    await resolveAccountId(payload);

    expect(payload).toEqual({ sub: 'auth-1', email: 'ada@example.com' });
  });

  it('points the token at an account created with another id', async () => {
    rows.push({ id: 'db-2', email: 'grace@example.com' });
    const payload: AuthTokenPayload = {
      sub: 'auth-2',
      email: 'Grace@Example.com',
    };

    await resolveAccountId(payload);

    expect(payload.sub).toBe('db-2');
    expect(getAuthUserId(payload)).toBe('auth-2');
    expect(lastQuery).toBe('email');
  });

  it('leaves a token without an account unchanged', async () => {
    const payload: AuthTokenPayload = {
      sub: 'auth-3',
      email: 'new@example.com',
    };

    await resolveAccountId(payload);

    expect(payload.sub).toBe('auth-3');
    expect(getAuthUserId(payload)).toBe('auth-3');
  });
});
