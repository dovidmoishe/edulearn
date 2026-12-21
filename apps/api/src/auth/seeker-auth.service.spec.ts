jest.mock('../../lib/supabase', () => ({ supabaseAdmin: {} }));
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
});
