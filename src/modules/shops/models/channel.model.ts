import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';

/** A monitorable channel, from the backend channel table or a Shopee Open API brand; what other modules read instead of shop rows. */
export interface Channel {
  key: string;
  platform: Platform;
  source: ShopSource;
  label: string;
  /** Row id of the backend channel table; null for brand TikTok and backend channels. */
  channelId: string | null;
  name?: string;
  /** TikTok handle without `@`; for Shopee the Seller Center username. */
  username?: string;
  userId?: number;
  shopId?: number;
  /** livestream-backend brand id of a `source: backend` channel only: it routes the stream to the backend. */
  brandId?: string;
  /** Brand whose on-air schedule decides the live kind; any channel may have one. */
  scheduleBrandId?: string;
}
