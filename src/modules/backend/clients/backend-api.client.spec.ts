import { BackendAuthError } from '../errors/backend-auth.error';
import { BackendRequestError } from '../errors/backend-request.error';
import { SESSION_NOT_CHECKABLE } from '../models/session-cart-answer.model';
import { AuthenticatedBackendTransport } from './authenticated-backend.transport';
import { BackendApiClient } from './backend-api.client';

describe('BackendApiClient', () => {
  const get = jest.fn();
  const client = new BackendApiClient({ get } as unknown as AuthenticatedBackendTransport);

  beforeEach(() => get.mockReset());

  it('reads the brands the account can see', async () => {
    get.mockResolvedValue([{ id: 'b1', name: 'One', is_connect_shopee: true }]);

    await expect(client.brands()).resolves.toEqual([{ id: 'b1', name: 'One' }]);
    expect(get).toHaveBeenCalledWith('/brands');
  });

  it('reads the board of a day, as the date query of the board endpoint', async () => {
    get.mockResolvedValue({ items: [] });

    await client.board('2026-01-15');

    expect(get).toHaveBeenCalledWith('/live-monitor/board', { date: '2026-01-15' });
  });

  it('asks for a session of a brand, escaping the brand id, with the timeout', async () => {
    get.mockResolvedValue({ is_live: true, play_url: 'https://p' });

    const { signal } = new AbortController();

    const answer = await client.playUrl('a/b', '123', 5000, signal);

    expect(get).toHaveBeenCalledWith(
      '/brands/a%2Fb/livestream/play_url',
      { session_id: '123' },
      5000,
      signal,
    );
    expect(answer.isLive).toBe(true);
  });
});

describe('BackendApiClient.sessionCart', () => {
  const get = jest.fn();
  const client = new BackendApiClient({ get } as unknown as AuthenticatedBackendTransport);

  beforeEach(() => get.mockReset());

  it('reads the cart of a session, escaping the brand id', async () => {
    get.mockResolvedValue({
      session_id: '123',
      is_live: true,
      cart_count: 2,
      pinned_item_id: 9,
      pinned_item_name: 'Serum',
      missing_item_ids: ['1', 2],
      extra_item_ids: [],
      compared: true,
      truncated: false,
      checked_at: '2026-11-23T01:00:00Z',
    });
    const { signal } = new AbortController();

    const answer = await client.sessionCart('a/b', '123', signal);

    expect(get).toHaveBeenCalledWith(
      '/brands/a%2Fb/livestream/session_cart',
      { session_id: '123' },
      undefined,
      signal,
    );
    expect(answer).toEqual({
      isLive: true,
      cartCount: 2,
      pinnedItemId: '9',
      pinnedItemName: 'Serum',
      missingItemIds: ['1', '2'],
      extraItemIds: [],
      compared: true,
      checkedAt: '2026-11-23T01:00:00Z',
    });
  });

  it.each([400, 403])('answers not checkable on a %i', async (status) => {
    get.mockRejectedValue(new BackendRequestError('x', status));

    await expect(client.sessionCart('b', 'SPIM-1')).resolves.toBe(SESSION_NOT_CHECKABLE);
  });

  it('reads the cart by shop id and treats 404 and 409 as not checkable', async () => {
    get.mockResolvedValueOnce({ is_live: true, cart_count: 1 });
    await client.shopSessionCart(77, '123');
    expect(get).toHaveBeenCalledWith(
      '/live-qc/session_cart',
      { shop_id: '77', session_id: '123' },
      undefined,
      undefined,
    );
    for (const status of [400, 403, 404, 409]) {
      get.mockRejectedValueOnce(new BackendRequestError('x', status));
      await expect(client.shopSessionCart(77, '1')).resolves.toBe(SESSION_NOT_CHECKABLE);
    }
    get.mockRejectedValueOnce(new BackendRequestError('x', 502));
    await expect(client.shopSessionCart(77, '1')).rejects.toBeInstanceOf(BackendRequestError);
  });

  it('keeps a 404 a failed poll on the brand route', async () => {
    get.mockRejectedValue(new BackendRequestError('x', 404));
    await expect(client.sessionCart('b', '1')).rejects.toBeInstanceOf(BackendRequestError);
  });

  it.each([401, 502, 0])('lets a %i fail the poll', async (status) => {
    get.mockRejectedValue(new BackendRequestError('x', status));

    await expect(client.sessionCart('b', '1')).rejects.toBeInstanceOf(BackendRequestError);
  });

  it('lets a refused login fail the poll', async () => {
    get.mockRejectedValue(new BackendAuthError('x', 403));

    await expect(client.sessionCart('b', '1')).rejects.toBeInstanceOf(BackendAuthError);
  });

  it.each([undefined, -1, 1.5, '2', null])('rejects a cart_count of %p', async (cartCount) => {
    get.mockResolvedValue({ is_live: true, cart_count: cartCount });

    await expect(client.sessionCart('b', '1')).rejects.toBeInstanceOf(BackendRequestError);
  });

  it('rejects an answer that is not an object', async () => {
    get.mockResolvedValue([]);

    await expect(client.sessionCart('b', '1')).rejects.toBeInstanceOf(BackendRequestError);
  });
});
