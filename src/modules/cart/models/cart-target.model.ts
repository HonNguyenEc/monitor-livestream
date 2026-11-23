/** The live a channel's cart is read for. */
export type CartTarget = {
  /** Unmasked session id of the resolve that found the live. */
  sessionId: string;
} & ({ brandId: string; shopId?: undefined } | { shopId: number; brandId?: undefined });
