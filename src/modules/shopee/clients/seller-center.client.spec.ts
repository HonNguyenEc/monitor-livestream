import {
  SELLER_CENTER_LOGIN_URL,
  SELLER_CENTER_SESSION_INFO_URL,
  SHOPEE_SHARE_REFERER,
} from '../constants/seller-center.constants';
import { SellerCenterClient } from './seller-center.client';
import { SESSION_ID, TEST_COOKIE, USER_ID } from '../fixtures/seller-center.fixtures';

const TIMEOUT = 1000;
const COOKIE_PAIR = `SPC_SC_SESSION=${TEST_COOKIE}`;

function mockFetch(body: unknown, init: { status?: number; url?: string } = {}): jest.SpyInstance {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    const response = new Response(JSON.stringify(body), { status: init.status ?? 200 });
    if (init.url) Object.defineProperty(response, 'url', { value: init.url });
    return Promise.resolve(response);
  });
}

function sentHeaders(spy: jest.SpyInstance, call = 0): Record<string, string> {
  return (spy.mock.calls[call] as [string, { headers: Record<string, string> }])[1].headers;
}

describe('SellerCenterClient', () => {
  const client = new SellerCenterClient();

  afterEach(() => jest.restoreAllMocks());

  describe('ongoingLive', () => {
    it('calls the ongoing API with the share-page referer and no cookie', async () => {
      const spy = mockFetch({ err_code: 0 });
      const result = await client.ongoingLive(USER_ID, TIMEOUT);
      expect(result).toEqual({ status: 200, data: { err_code: 0 } });
      expect(spy.mock.calls[0][0]).toBe(
        `https://live.shopee.vn/api/v1/shop_page/live/ongoing?uid=${USER_ID}`,
      );
      expect(sentHeaders(spy).referer).toBe(SHOPEE_SHARE_REFERER);
      expect(sentHeaders(spy).Cookie).toBeUndefined();
    });
  });

  describe('sessionInfo', () => {
    it('sends the cookie only to Seller Center, as SPC_SC_SESSION=<value>', async () => {
      const spy = mockFetch({ code: 0 });
      await client.sessionInfo(SESSION_ID, TEST_COOKIE, TIMEOUT);
      expect(spy.mock.calls[0][0]).toBe(`${SELLER_CENTER_SESSION_INFO_URL}${SESSION_ID}`);
      expect(sentHeaders(spy).Cookie).toBe(COOKIE_PAIR);
      expect(sentHeaders(spy).referer).toBe('https://banhang.shopee.vn/');
    });

    it('keeps an already stored SPC_SC_SESSION=<value> pair unchanged', async () => {
      const spy = mockFetch({ code: 0 });
      await client.sessionInfo(SESSION_ID, COOKIE_PAIR, TIMEOUT);
      expect(sentHeaders(spy).Cookie).toBe(COOKIE_PAIR);
    });
  });

  describe('cookie forms', () => {
    it('prefixes a bare value that contains = padding', async () => {
      const spy = mockFetch({ code: 0 });
      await client.sessionInfo(SESSION_ID, 'abc==', TIMEOUT);
      expect(sentHeaders(spy).Cookie).toBe('SPC_SC_SESSION=abc==');
    });
  });

  describe('loginUserId', () => {
    it('returns the numeric id on 200', async () => {
      const spy = mockFetch({ id: USER_ID });
      await expect(client.loginUserId(TEST_COOKIE, TIMEOUT)).resolves.toMatchObject({
        status: 200,
        userId: USER_ID,
      });
      expect(spy.mock.calls[0][0]).toBe(SELLER_CENTER_LOGIN_URL);
      expect(sentHeaders(spy).Cookie).toBe(COOKIE_PAIR);
    });

    it('returns no id but keeps the status on a non-200 answer', async () => {
      mockFetch({ id: USER_ID }, { status: 401 });
      await expect(client.loginUserId(TEST_COOKIE, TIMEOUT)).resolves.toMatchObject({
        status: 401,
        userId: null,
      });
    });

    it('flags a 200 whose body is not JSON', async () => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>', { status: 200 }));
      await expect(client.loginUserId(TEST_COOKIE, TIMEOUT)).resolves.toMatchObject({
        status: 200,
        userId: null,
        invalidBody: true,
      });
    });

    it('returns null when the id is missing or not digits', async () => {
      mockFetch({ id: 'abc' });
      await expect(client.loginUserId(TEST_COOKIE, TIMEOUT)).resolves.toMatchObject({
        userId: null,
      });
      mockFetch({});
      await expect(client.loginUserId(TEST_COOKIE, TIMEOUT)).resolves.toMatchObject({
        userId: null,
      });
    });
  });

  describe('unsafe ids', () => {
    it('rejects a login id beyond the safe integer range', async () => {
      mockFetch({ id: '9007199254740993' });
      await expect(client.loginUserId(TEST_COOKIE, TIMEOUT)).resolves.toMatchObject({
        userId: null,
      });
    });
  });
});
