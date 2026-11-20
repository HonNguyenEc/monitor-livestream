import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { DEFAULT_ALLOWED_ORIGINS } from '../src/common/constants/app.constants';
import { ErrorMessage } from '../src/common/constants/error-messages.constants';
import { createTestApp } from './helpers/create-test-app';
import { apiPath, callApi, expectError, TEST_ACCESS_TOKEN } from './helpers/http';

describe('Access token (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['without a token', {}],
    ['with a wrong token', { authorization: 'Bearer wrong' }],
  ])('refuses an API route %s with 401 UNAUTHORIZED', async (_case, headers) => {
    const response = await app.inject({ method: 'GET', url: apiPath('/shops'), headers });

    expectError(response, 401, 'UNAUTHORIZED');
    expect(response.json().detail).toBe(ErrorMessage.unauthorized);
  });

  it('refuses a write without a token before it runs', async () => {
    const response = await app.inject({ method: 'POST', url: apiPath('/monitor/stop') });

    expectError(response, 401, 'UNAUTHORIZED');
  });

  it('answers with the token', async () => {
    const response = await callApi(app, 'GET', '/shops');

    expect(response.statusCode).toBe(200);
  });

  it('lets the admin page read the 401, so it can pair again', async () => {
    const response = await app.inject({
      method: 'GET',
      url: apiPath('/shops'),
      headers: { origin: DEFAULT_ALLOWED_ORIGINS, 'sec-fetch-site': 'cross-site' },
    });

    expectError(response, 401, 'UNAUTHORIZED');
    expect(response.headers['access-control-allow-origin']).toBe(DEFAULT_ALLOWED_ORIGINS);
  });

  it('serves health without a token', async () => {
    const response = await app.inject({ method: 'GET', url: apiPath('/health') });

    expect(response.statusCode).toBe(200);
  });

  it('answers a CORS preflight without a token and allows the Authorization header', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: apiPath('/shops'),
      headers: {
        origin: DEFAULT_ALLOWED_ORIGINS,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });

    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(DEFAULT_ALLOWED_ORIGINS);
    expect(String(response.headers['access-control-allow-headers'])).toContain('Authorization');
  });

  it('checks Host before the token', async () => {
    const response = await app.inject({
      method: 'GET',
      url: apiPath('/shops'),
      headers: { host: 'attacker.example', authorization: `Bearer ${TEST_ACCESS_TOKEN}` },
    });

    expectError(response, 403, 'HOST_NOT_ALLOWED');
  });
});
