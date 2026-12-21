const supabaseAuthAdmin = {
  createUser: jest.fn(),
  generateLink: jest.fn(),
};
jest.mock('../../lib/supabase', () => ({
  supabaseAdmin: { auth: { admin: supabaseAuthAdmin } },
}));
jest.mock('./auth.service', () => ({
  AuthService: class AuthService {},
}));

import { generateKeyPairSync, sign } from 'crypto';
import { PublicKey } from '@solana/web3.js';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { parseSignInMessage, SeekerAuthService } from './seeker-auth.service';

function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  // The last 32 bytes of the SPKI DER are the raw public key.
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { address: new PublicKey(raw).toBase58(), privateKey };
}

function message(domain: string, address: string, nonce: string) {
  return [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    '',
    'Sign in to EduLearn with your Seeker wallet.',
    '',
    'URI: https://edulearn.fun',
    'Version: 1',
    'Chain ID: mainnet',
    `Nonce: ${nonce}`,
    'Issued At: 2026-12-21T10:00:00.000Z',
  ].join('\n');
}

describe('parseSignInMessage', () => {
  it('reads the domain, address and nonce', () => {
    expect(
      parseSignInMessage(message('edulearn.fun', 'Addr', 'abc123')),
    ).toEqual({
      domain: 'edulearn.fun',
      address: 'Addr',
      nonce: 'abc123',
      expirationTime: undefined,
    });
  });

  it('rejects text that is not a sign-in message', () => {
    expect(parseSignInMessage('hello')).toBeNull();
  });
});

describe('SeekerAuthService', () => {
  const nonces = new Set<string>();
  const redis = {
    set: jest.fn((key: string) => {
      nonces.add(key);
      return Promise.resolve('OK');
    }),
    del: jest.fn((key: string) => Promise.resolve(nonces.delete(key) ? 1 : 0)),
  };
  const service = new SeekerAuthService(
    new AuthService(
      ...([] as unknown as ConstructorParameters<typeof AuthService>),
    ),
    redis as never,
  );
  const verify = (request: {
    address: string;
    signedMessage: string;
    signature: string;
  }) =>
    (
      service as unknown as {
        verifySignedMessage(r: typeof request): Promise<{ address: string }>;
      }
    ).verifySignedMessage(request);

  function signed(
    signer: ReturnType<typeof wallet>,
    text: string,
    address = signer.address,
  ) {
    const bytes = Buffer.from(text, 'utf8');
    return {
      address,
      signedMessage: bytes.toString('base64'),
      signature: sign(null, bytes, signer.privateKey).toString('base64'),
    };
  }

  it('accepts a challenge signed by the wallet, once', async () => {
    const signer = wallet();
    const { nonce } = await service.createChallenge();
    const request = signed(
      signer,
      message('edulearn.fun', signer.address, nonce),
    );

    await expect(verify(request)).resolves.toMatchObject({
      address: signer.address,
    });
    await expect(verify(request)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a signature from another wallet', async () => {
    const signer = wallet();
    const other = wallet();
    const { nonce } = await service.createChallenge();
    const request = signed(
      other,
      message('edulearn.fun', signer.address, nonce),
      signer.address,
    );

    await expect(verify(request)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a message signed for another site', async () => {
    const signer = wallet();
    const { nonce } = await service.createChallenge();
    const request = signed(
      signer,
      message('evil.example', signer.address, nonce),
    );

    await expect(verify(request)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a nonce it did not issue', async () => {
    const signer = wallet();
    const request = signed(
      signer,
      message('edulearn.fun', signer.address, 'made-up-nonce'),
    );

    await expect(verify(request)).rejects.toThrow(UnauthorizedException);
  });

  describe('signIn', () => {
    const authService = (
      service as unknown as { authService: Record<string, jest.Mock> }
    ).authService;

    beforeEach(() => {
      supabaseAuthAdmin.createUser.mockReset();
      supabaseAuthAdmin.generateLink.mockReset();
      authService.getSeekerUser = jest.fn().mockResolvedValue(null);
      authService.createSeekerUser = jest.fn();
    });

    async function signedChallenge(signer: ReturnType<typeof wallet>) {
      const { nonce } = await service.createChallenge();
      return signed(signer, message('edulearn.fun', signer.address, nonce));
    }

    it('gives a new wallet an unpredictable placeholder email', async () => {
      const signer = wallet();
      supabaseAuthAdmin.createUser.mockResolvedValue({ error: null });
      supabaseAuthAdmin.generateLink.mockResolvedValue({
        data: { properties: {}, user: { id: 'x' } },
        error: null,
      });

      await expect(
        service.signIn(await signedChallenge(signer)),
      ).rejects.toThrow(UnauthorizedException);
      const calls = supabaseAuthAdmin.createUser.mock.calls as [
        { email: string; app_metadata: unknown },
      ][];
      const { email, app_metadata } = calls[0][0];
      const hex = Buffer.from(new PublicKey(signer.address).toBytes()).toString(
        'hex',
      );
      expect(email).toMatch(/^[0-9a-f]{32}@seeker\.edulearn\.fun$/);
      expect(email).not.toContain(hex);
      expect(app_metadata).toEqual({
        provider: 'seeker',
        wallet_address: signer.address,
      });
    });

    it('refuses to adopt an auth user that already exists', async () => {
      supabaseAuthAdmin.createUser.mockResolvedValue({
        error: { code: 'email_exists', message: 'exists' },
      });

      await expect(
        service.signIn(await signedChallenge(wallet())),
      ).rejects.toThrow(UnauthorizedException);
      expect(supabaseAuthAdmin.generateLink).not.toHaveBeenCalled();
    });

    it('refuses an auth user that was not created for this wallet', async () => {
      supabaseAuthAdmin.createUser.mockResolvedValue({ error: null });
      supabaseAuthAdmin.generateLink.mockResolvedValue({
        data: {
          properties: { hashed_token: 'hash' },
          user: { id: 'attacker', app_metadata: { provider: 'email' } },
        },
        error: null,
      });

      await expect(
        service.signIn(await signedChallenge(wallet())),
      ).rejects.toThrow(UnauthorizedException);
      expect(authService.createSeekerUser).not.toHaveBeenCalled();
    });

    it("refuses a link for someone other than the wallet's account", async () => {
      authService.getSeekerUser = jest
        .fn()
        .mockResolvedValue({ id: 'account-1', email: 'a@seeker.edulearn.fun' });
      supabaseAuthAdmin.generateLink.mockResolvedValue({
        data: {
          properties: { hashed_token: 'hash' },
          user: { id: 'someone-else', app_metadata: {} },
        },
        error: null,
      });

      await expect(
        service.signIn(await signedChallenge(wallet())),
      ).rejects.toThrow(UnauthorizedException);
      expect(supabaseAuthAdmin.createUser).not.toHaveBeenCalled();
    });
  });
});
