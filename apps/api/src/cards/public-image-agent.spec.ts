import { isFetchableImageUrl, isPublicAddress } from './public-image-agent';

describe('public image fetching', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.5',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a00:1',
    'fd00::1',
    'fe80::1',
  ])('treats %s as private', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '104.18.0.1', '2606:4700::1111'])(
    'treats %s as public',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it.each([
    'http://example.com/a.png',
    'https://localhost/a.png',
    'https://127.0.0.1/a.png',
    'https://[::1]/a.png',
    'https://169.254.169.254/latest/meta-data',
    'https://user:pass@example.com/a.png',
    'file:///etc/passwd',
    'not a url',
  ])('refuses %s', (url) => {
    expect(isFetchableImageUrl(url)).toBe(false);
  });

  it('accepts a public https image url', () => {
    expect(
      isFetchableImageUrl(
        'https://lmektyexzejjvisjpzxu.supabase.co/storage/v1/object/public/media/logo.png',
      ),
    ).toBe(true);
  });
});
