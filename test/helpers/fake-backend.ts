import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { BackendRequestError } from '../../src/modules/backend/errors/backend-request.error';
import { backendKey } from '../../src/modules/shops/utils/shop-identity';
import { callApi } from './http';

export const ADMIN_SESSION = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  email: 'admin@example.com',
  name: 'Sample Admin',
};
export const BRAND_ID = '0123456789abcdef0123456789abcdef';
export const BRAND_NAME = 'Sample Brand';
export const BRAND_KEY = backendKey(BRAND_ID);

export const ADMIN_ACCESS = {
  user_id: 7,
  role: 'admin',
  all_brands: false,
  brand_ids: [],
  pages: [],
};

export interface FakeBackendData {
  /** The /auth/me/access answer, whatever token is sent. */
  access: unknown;
  brands: unknown;
  channels: unknown;
  board: unknown;
  playUrl: unknown;
  sessionCart: unknown;
  /** Replaces the answer of a path ending with the key by a failure. */
  failures: Record<string, BackendRequestError>;
}

/** A stand-in for BackendHttpClient that routes by URL path; tests change `data` between calls. */
export function fakeBackend(initial: Partial<FakeBackendData> = {}): {
  data: FakeBackendData;
  request: jest.Mock;
} {
  const data: FakeBackendData = {
    access: ADMIN_ACCESS,
    brands: [{ id: BRAND_ID, name: BRAND_NAME, is_connect_shopee: true }],
    channels: { items: [] },
    board: { items: [] },
    playUrl: { session_id: '', is_live: false, play_url: '' },
    sessionCart: { is_live: true, cart_count: 0 },
    failures: {},
    ...initial,
  };
  const request = jest.fn(async (_method: string, url: string) => {
    const { pathname } = new URL(url);
    const failure = Object.entries(data.failures).find(([suffix]) => pathname.endsWith(suffix));
    if (failure) throw failure[1];
    if (pathname.endsWith('/auth/me/access')) return data.access;
    if (pathname.endsWith('/live-monitor/board')) return data.board;
    if (pathname.endsWith('/live-qc/channels')) return data.channels;
    if (pathname.endsWith('/play_url')) return data.playUrl;
    if (pathname.endsWith('/session_cart')) return data.sessionCart;
    if (pathname.endsWith('/brands')) return data.brands;
    throw new Error(`Unexpected backend request ${pathname}`);
  });
  return { data, request };
}

/** Pushes the admin session of the fake backend, which also syncs its brands, channels and board. */
export async function loginToFakeBackend(app: NestFastifyApplication): Promise<void> {
  const response = await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION);
  if (response.statusCode !== 200) {
    throw new Error(`Fake backend session push answered ${response.statusCode}`);
  }
}
