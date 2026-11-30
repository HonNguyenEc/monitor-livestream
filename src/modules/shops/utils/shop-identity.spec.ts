import { backendKey, sanitizeKeyPart, shopeeKey, tiktokKey } from './shop-identity';

describe('channel keys', () => {
  it.each([
    ['unidry_official', 'tiktok_unidry_official'],
    ['bongbachtuyet.official', 'tiktok_bongbachtuyet_official'],
    ['a b/c?d😀e', 'tiktok_a_b_c_d_e'],
  ])('keys the TikTok handle %s as %s', (username, key) => {
    expect(tiktokKey(username)).toBe(key);
  });

  it('keys a manual Shopee row by its user id', () => {
    expect(shopeeKey(61924024)).toBe('shopee_61924024');
  });

  it.each([
    ['6512bd43d9caa6e02c990b0a82652dca', 'shopee_api_a9c71ad9a2'],
    ['42', 'shopee_api_92cfceb39d'],
  ])('keys a Shopee Open API brand by the first 10 hex chars of sha1(%s)', (brandId, key) => {
    expect(backendKey(brandId)).toBe(key);
  });

  it('replaces an unsafe character with one underscore', () => {
    expect(sanitizeKeyPart('Nguyễn')).toBe('Nguy_n');
  });
});
