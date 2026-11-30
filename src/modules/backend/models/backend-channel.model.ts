import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';

/** A row of GET /live-qc/channels (also the layout of channels.json), kept in the backend's snake_case. */
export interface BackendChannel {
  source: ShopSource.MANUAL | ShopSource.BRAND_TIKTOK;
  /** Row id of the channel table; null for a row derived from a brand's TikTok config. */
  id: string | null;
  platform: Platform;
  name: string;
  username: string;
  shopee_user_id: number | null;
  shopee_shop_id: number | null;
  brand_id: string | null;
  is_active: boolean;
}

/** The cached list and the user id of the session that produced it. */
export interface ChannelCache {
  user_id: number;
  items: BackendChannel[];
}
