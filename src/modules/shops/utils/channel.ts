import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { BackendBrand, BackendChannel } from '../../backend';
import { Channel } from '../models/channel.model';
import { backendKey, shopeeKey, tiktokKey } from './shop-identity';

/** A row of the backend channel table (or brand TikTok config) as a channel; its brand only feeds the live kind, since only `source: backend` channels are routed to the backend. */
export function fromBackendRow(row: BackendChannel): Channel {
  const tiktok = row.platform === Platform.TIKTOK;
  const userId = row.shopee_user_id ?? undefined;
  return {
    key: tiktok ? tiktokKey(row.username) : shopeeKey(userId as number),
    platform: row.platform,
    source: row.source,
    label: row.name || row.username || String(userId),
    channelId: row.id,
    name: row.name || undefined,
    username: row.username || undefined,
    userId,
    shopId: row.shopee_shop_id ?? undefined,
    scheduleBrandId: row.brand_id ?? undefined,
  };
}

/** A brand connected to the Shopee Open API; its stream comes from the backend. */
export function fromBrand(brand: BackendBrand): Channel {
  return {
    key: backendKey(brand.id),
    platform: Platform.SHOPEE,
    source: ShopSource.BACKEND,
    label: brand.name,
    channelId: null,
    name: brand.name,
    brandId: brand.id,
    scheduleBrandId: brand.id,
  };
}
