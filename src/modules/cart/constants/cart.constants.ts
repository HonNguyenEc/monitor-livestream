/** Time between two cart polls of one live channel. */
export const CART_POLL_INTERVAL_MS = 90_000;

/** Consecutive empty polls before the cart is called empty; one alone is the start of a live or an item set being applied. */
export const EMPTY_POLLS_BEFORE_EMPTY = 2;
