import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';

import { DEFAULT_ALLOWED_ORIGINS } from '../src/common/constants/app.constants';
import { createTestApp } from './helpers/create-test-app';
import { expectError, TEST_ACCESS_TOKEN } from './helpers/http';

const FOREIGN_ORIGIN = 'https://evil.example';

describe('Pairing page (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const openPair = (
    query: string,
    headers: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> =>
    app.inject({ method: 'GET', url: `/pair${query}`, headers });

  const expectPairHeaders = (response: LightMyRequestResponse): void => {
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  };

  it('serves the consent page for an allowed origin without a token', async () => {
    const response = await openPair(`?origin=${encodeURIComponent(DEFAULT_ALLOWED_ORIGINS)}`);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
    expectPairHeaders(response);
    const nonce = /<script nonce="([^"]+)">/.exec(response.body)?.[1];
    expect(nonce).toBeDefined();
    expect(response.headers['content-security-policy']).toBe(
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    expect(response.body).toContain(`const token = "${TEST_ACCESS_TOKEN}";`);
    expect(response.body).toContain(`const origin = "${DEFAULT_ALLOWED_ORIGINS}";`);
  });

  it('uses a new nonce for every answer', async () => {
    const query = `?origin=${encodeURIComponent(DEFAULT_ALLOWED_ORIGINS)}`;
    const [first, second] = await Promise.all([openPair(query), openPair(query)]);

    expect(first.headers['content-security-policy']).not.toBe(
      second.headers['content-security-policy'],
    );
  });

  it.each([
    ['a foreign origin', `?origin=${encodeURIComponent(FOREIGN_ORIGIN)}`],
    ['an allowed origin with a trailing slash', `?origin=${DEFAULT_ALLOWED_ORIGINS}/`],
    ['an allowed origin in capitals', `?origin=${DEFAULT_ALLOWED_ORIGINS.toUpperCase()}`],
    ['two origins', `?origin=${DEFAULT_ALLOWED_ORIGINS}&origin=${DEFAULT_ALLOWED_ORIGINS}`],
    ['no origin', ''],
  ])('refuses %s with a short text and no token', async (_case, query) => {
    const response = await openPair(query);

    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
    expectPairHeaders(response);
    expect(response.body).toContain('Không ghép nối được');
    expect(response.body).not.toContain(TEST_ACCESS_TOKEN);
  });

  it('opens from the admin site, which the browser marks cross-site', async () => {
    const response = await openPair(`?origin=${encodeURIComponent(DEFAULT_ALLOWED_ORIGINS)}`, {
      'sec-fetch-site': 'cross-site',
      'sec-fetch-dest': 'document',
    });

    expect(response.statusCode).toBe(200);
  });

  it.each(['iframe', 'empty', 'script', 'image'])(
    'still refuses a cross-site %s request',
    async (dest) => {
      const response = await openPair(`?origin=${encodeURIComponent(DEFAULT_ALLOWED_ORIGINS)}`, {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-dest': dest,
      });

      expectError(response, 403, 'ORIGIN_NOT_ALLOWED');
    },
  );

  it('refuses a rebound DNS name', async () => {
    const response = await openPair(`?origin=${encodeURIComponent(DEFAULT_ALLOWED_ORIGINS)}`, {
      host: 'attacker.example',
    });

    expectError(response, 403, 'HOST_NOT_ALLOWED');
  });

  it('is not served under the API prefix', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/pair?origin=${encodeURIComponent(DEFAULT_ALLOWED_ORIGINS)}`,
      headers: { authorization: `Bearer ${TEST_ACCESS_TOKEN}` },
    });

    expect(response.statusCode).toBe(404);
  });
});
