import { CartState } from '../../../common/enums/cart-state.enum';
import { SessionCartAnswer } from '../../backend';
import { CartTrack, NO_CART_TRACK } from '../models/live-cart.model';
import { afterFailedPoll, afterPoll } from './cart-track';

const NOW = new Date('2026-11-23T02:00:00.000Z');
const BACKEND_TIME = '2026-11-23T01:59:00.000Z';

const answer = (changes: Partial<SessionCartAnswer> = {}): SessionCartAnswer => ({
  isLive: true,
  cartCount: 3,
  pinnedItemId: '9',
  pinnedItemName: 'Serum',
  missingItemIds: [],
  extraItemIds: [],
  compared: true,
  checkedAt: BACKEND_TIME,
  ...changes,
});

const empty = answer({ cartCount: 0, pinnedItemId: null, pinnedItemName: null });

describe('afterPoll', () => {
  it.each<[string, Partial<SessionCartAnswer>, CartState]>([
    ['products, nothing missing', {}, CartState.OK],
    ['products with a missing one, compared', { missingItemIds: ['1'] }, CartState.MISSING_ITEMS],
    ['an extra product only', { extraItemIds: ['7'] }, CartState.OK],
    ['products not compared', { compared: false }, CartState.OK],
    ['a truncated, uncompared poll', { compared: false, cartCount: 500 }, CartState.OK],
    ['missing ids of an uncompared poll', { compared: false, missingItemIds: ['1'] }, CartState.OK],
  ])('%s', (_name, changes, state) => {
    expect(afterPoll(NO_CART_TRACK, answer(changes), NOW).cart?.state).toBe(state);
  });

  it('copies the answer into the cart, with the backend time of the poll', () => {
    const { cart } = afterPoll(
      NO_CART_TRACK,
      answer({ missingItemIds: ['1'], extraItemIds: ['7'] }),
      NOW,
    );

    expect(cart).toEqual({
      state: CartState.MISSING_ITEMS,
      count: 3,
      pinned_item_id: '9',
      pinned_item_name: 'Serum',
      missing_item_ids: ['1'],
      extra_item_ids: ['7'],
      compared: true,
      checked_at: BACKEND_TIME,
    });
  });

  it('stamps the poll with the local time when the backend sent none', () => {
    const { cart } = afterPoll(NO_CART_TRACK, answer({ checkedAt: null }), NOW);

    expect(cart?.checked_at).toBe(NOW.toISOString());
  });

  it('is unknown after the first empty poll and empty after the second in a row', () => {
    const first = afterPoll(NO_CART_TRACK, empty, NOW);
    const second = afterPoll(first, empty, NOW);

    expect(first.cart).toMatchObject({ state: CartState.UNKNOWN, count: 0 });
    expect(second.cart).toMatchObject({ state: CartState.EMPTY, count: 0 });
  });

  it('a poll with products restarts the empty run', () => {
    const filled = afterPoll(afterPoll(NO_CART_TRACK, empty, NOW), answer(), NOW);

    expect(filled.emptyPolls).toBe(0);
    expect(afterPoll(filled, empty, NOW).cart?.state).toBe(CartState.UNKNOWN);
  });

  it('an is_live false answer is a failed poll: values kept, unknown, empty run reset', () => {
    const good = afterPoll(NO_CART_TRACK, answer(), NOW);

    const after = afterPoll(good, answer({ isLive: false, cartCount: 0 }), NOW);

    expect(after).toEqual({ cart: { ...good.cart, state: CartState.UNKNOWN }, emptyPolls: 0 });
  });
});

describe('afterFailedPoll', () => {
  it('keeps the last good values, with checked_at of that poll, and resets the empty run', () => {
    const emptied: CartTrack = afterPoll(afterPoll(NO_CART_TRACK, empty, NOW), empty, NOW);

    const failed = afterFailedPoll(emptied);

    expect(failed.cart).toEqual({ ...emptied.cart, state: CartState.UNKNOWN });
    expect(failed.emptyPolls).toBe(0);
    expect(afterPoll(failed, empty, NOW).cart?.state).toBe(CartState.UNKNOWN);
  });

  it('leaves the cart null before the first good poll', () => {
    expect(afterFailedPoll(NO_CART_TRACK).cart).toBeNull();
  });

  it('the next good poll restores the state', () => {
    const failed = afterFailedPoll(afterPoll(NO_CART_TRACK, answer(), NOW));

    expect(afterPoll(failed, answer(), NOW).cart?.state).toBe(CartState.OK);
  });
});
