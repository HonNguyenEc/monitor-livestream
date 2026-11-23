/** The live a channel's cart is read for. */
export interface CartTarget {
  brandId: string;
  /** Unmasked session id of the backend play_url answer that resolved the live. */
  sessionId: string;
}
