import { CartState } from '../../../common/enums/cart-state.enum';
import {
  BackendRequestError,
  BackendSessionCartGateway,
  SESSION_NOT_CHECKABLE,
} from '../../backend';
import { CART_POLL_INTERVAL_MS } from '../constants/cart.constants';
import { CartPoller } from './cart.poller';

const KEY = 'shopee_api_x';
const TARGET = { brandId: 'brand-1', sessionId: 'session-1' };
const GOOD = {
  isLive: true,
  cartCount: 2,
  pinnedItemId: '9',
  pinnedItemName: 'Serum',
  missingItemIds: [],
  extraItemIds: [],
  compared: true,
  checkedAt: '2026-11-23T01:00:00.000Z',
};
const EMPTY = { ...GOOD, cartCount: 0 };

describe('CartPoller', () => {
  let epoch: number;
  let sessionCart: jest.Mock;
  let poller: CartPoller;

  beforeEach(() => {
    jest.useFakeTimers();
    epoch = 1;
    sessionCart = jest.fn().mockResolvedValue(GOOD);
    const gateway = {
      get epoch() {
        return epoch;
      },
      sessionCart,
    } as unknown as BackendSessionCartGateway;
    poller = new CartPoller(gateway);
  });
  afterEach(() => {
    poller.onModuleDestroy();
    jest.useRealTimers();
  });

  const tick = (ms = CART_POLL_INTERVAL_MS): Promise<void> => jest.advanceTimersByTimeAsync(ms);

  it('polls at once, then every 90 s, with the resolved session id', async () => {
    poller.track(KEY, TARGET);
    await tick(0);

    expect(sessionCart).toHaveBeenCalledTimes(1);
    expect(sessionCart).toHaveBeenCalledWith(
      expect.objectContaining(TARGET),
      expect.any(AbortSignal),
    );
    expect(poller.get(KEY)).toMatchObject({ state: CartState.OK, count: 2 });
    await tick();
    await tick();
    expect(sessionCart).toHaveBeenCalledTimes(3);
  });

  it('tracking the same live again neither polls nor restarts the timer', async () => {
    poller.track(KEY, TARGET);
    await tick(0);
    poller.track(KEY, TARGET);
    await tick(0);

    expect(sessionCart).toHaveBeenCalledTimes(1);
  });

  it('is empty only on the second empty poll in a row', async () => {
    sessionCart.mockResolvedValue(EMPTY);
    poller.track(KEY, TARGET);
    await tick(0);
    expect(poller.get(KEY)).toMatchObject({ state: CartState.UNKNOWN, count: 0 });

    await tick();

    expect(poller.get(KEY)?.state).toBe(CartState.EMPTY);
  });

  it('a failed poll keeps the last good values as unknown and resets the empty run', async () => {
    sessionCart
      .mockResolvedValueOnce(EMPTY)
      .mockRejectedValueOnce(new BackendRequestError('x', 502));
    poller.track(KEY, TARGET);
    await tick(0);
    await tick();

    expect(poller.get(KEY)).toMatchObject({ state: CartState.UNKNOWN, checked_at: GOOD.checkedAt });
    sessionCart.mockResolvedValue(EMPTY);
    await tick();
    expect(poller.get(KEY)?.state).toBe(CartState.UNKNOWN);
  });

  it('keeps the cart null while no poll has succeeded', async () => {
    sessionCart.mockRejectedValue(new BackendRequestError('x', 502));
    poller.track(KEY, TARGET);
    await tick(0);

    expect(poller.get(KEY)).toBeNull();
  });

  it('a not checkable session clears the cart and is not asked again', async () => {
    poller.track(KEY, TARGET);
    await tick(0);
    sessionCart.mockResolvedValue(SESSION_NOT_CHECKABLE);
    await tick();
    expect(poller.get(KEY)).toBeNull();

    await tick(CART_POLL_INTERVAL_MS * 3);

    expect(sessionCart).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a new session id or a new live polls a not checkable channel again', async () => {
    sessionCart.mockResolvedValue(SESSION_NOT_CHECKABLE);
    poller.track(KEY, TARGET);
    await tick(0);
    sessionCart.mockResolvedValue(GOOD);

    poller.track(KEY, { ...TARGET, sessionId: 'session-2' });
    await tick(0);
    expect(poller.get(KEY)?.state).toBe(CartState.OK);

    sessionCart.mockResolvedValue(SESSION_NOT_CHECKABLE);
    poller.drop(KEY);
    poller.track(KEY, TARGET);
    await tick(0);
    sessionCart.mockResolvedValue(GOOD);
    poller.drop(KEY);
    poller.track(KEY, TARGET);
    await tick(0);
    expect(poller.get(KEY)?.state).toBe(CartState.OK);
  });

  it('a new session id starts afresh: null until its first good poll', async () => {
    poller.track(KEY, TARGET);
    await tick(0);
    sessionCart.mockReturnValue(new Promise(() => undefined));

    poller.track(KEY, { ...TARGET, sessionId: 'session-2' });

    expect(poller.get(KEY)).toBeNull();
  });

  it('drop clears the timer, aborts the call in flight and forgets the cart', async () => {
    let signal: AbortSignal | undefined;
    sessionCart.mockImplementation((_target: unknown, given: AbortSignal) => {
      signal = given;
      return new Promise(() => undefined);
    });
    poller.track(KEY, TARGET);
    await tick(0);

    poller.drop(KEY);

    expect(signal?.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    expect(poller.get(KEY)).toBeNull();
  });

  it('an answer that lands after the drop is ignored', async () => {
    let answer: (value: unknown) => void = () => undefined;
    sessionCart.mockReturnValueOnce(new Promise((done) => (answer = done)));
    poller.track(KEY, TARGET);
    poller.drop(KEY);
    sessionCart.mockReturnValue(new Promise(() => undefined));
    poller.track(KEY, TARGET);

    answer(GOOD);
    await tick(0);

    expect(poller.get(KEY)).toBeNull();
  });

  it('forgets the cart of a login that ended and stops its timer', async () => {
    poller.track(KEY, TARGET);
    await tick(0);

    epoch = 2;

    expect(poller.get(KEY)).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a tick that finds the login ended drops the channel without asking', async () => {
    poller.track(KEY, TARGET);
    await tick(0);
    epoch = 2;
    await tick();

    expect(sessionCart).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind when the module is destroyed', async () => {
    poller.track(KEY, TARGET);
    poller.track('other', TARGET);
    await tick(0);

    poller.onModuleDestroy();

    expect(jest.getTimerCount()).toBe(0);
  });

  it('never overlaps two polls of one channel', async () => {
    sessionCart.mockReturnValue(new Promise(() => undefined));
    poller.track(KEY, TARGET);
    await tick(CART_POLL_INTERVAL_MS * 3);

    expect(sessionCart).toHaveBeenCalledTimes(1);
  });
});
