import { CartState } from '../../../common/enums/cart-state.enum';

/** The cart of a live as the last good poll left it; the shape of `cart` in the API. */
export interface LiveCart {
  state: CartState;
  count: number;
  pinned_item_id: string | null;
  pinned_item_name: string | null;
  missing_item_ids: string[];
  extra_item_ids: string[];
  compared: boolean;
  checked_at: string;
}

/** What a session has shown so far: the cart (null before the first good poll) and the run of empty polls. */
export interface CartTrack {
  cart: LiveCart | null;
  emptyPolls: number;
}

export const NO_CART_TRACK: Readonly<CartTrack> = Object.freeze({ cart: null, emptyPolls: 0 });
