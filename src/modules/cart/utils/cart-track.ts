import { CartState } from '../../../common/enums/cart-state.enum';
import { SessionCartAnswer } from '../../backend';
import { EMPTY_POLLS_BEFORE_EMPTY } from '../constants/cart.constants';
import { CartTrack } from '../models/live-cart.model';

/** A poll that failed, or that the backend answered with `is_live: false`: keep the last good values, but vouch for none. */
export function afterFailedPoll(track: CartTrack): CartTrack {
  const cart = track.cart && { ...track.cart, state: CartState.UNKNOWN };
  return { cart, emptyPolls: 0 };
}

/** The track after a poll the backend answered; a not live answer counts as a failed poll. */
export function afterPoll(track: CartTrack, answer: SessionCartAnswer, now: Date): CartTrack {
  if (!answer.isLive) return afterFailedPoll(track);
  const emptyPolls = answer.cartCount > 0 ? 0 : track.emptyPolls + 1;
  return {
    emptyPolls,
    cart: {
      state: stateOf(answer, emptyPolls),
      count: answer.cartCount,
      pinned_item_id: answer.pinnedItemId,
      pinned_item_name: answer.pinnedItemName,
      missing_item_ids: answer.missingItemIds,
      extra_item_ids: answer.extraItemIds,
      compared: answer.compared,
      checked_at: answer.checkedAt ?? now.toISOString(),
    },
  };
}

function stateOf(answer: SessionCartAnswer, emptyPolls: number): CartState {
  if (answer.cartCount === 0) {
    return emptyPolls >= EMPTY_POLLS_BEFORE_EMPTY ? CartState.EMPTY : CartState.UNKNOWN;
  }
  return answer.compared && answer.missingItemIds.length > 0
    ? CartState.MISSING_ITEMS
    : CartState.OK;
}
