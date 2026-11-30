import { Platform } from '../../src/common/enums/platform.enum';
import { ShopSource } from '../../src/common/enums/shop-source.enum';
import { BackendChannel } from '../../src/modules/backend/models/backend-channel.model';
import { ADMIN_ACCESS } from './fake-backend';

export const CHANNELS_FILE_NAME = 'channels.json';

/** A `manual` TikTok row of GET /live-qc/channels. */
export function tiktokRow(
  username: string,
  overrides: Partial<BackendChannel> = {},
): BackendChannel {
  return {
    source: ShopSource.MANUAL,
    id: `id-${username}`,
    platform: Platform.TIKTOK,
    name: '',
    username,
    shopee_user_id: null,
    shopee_shop_id: null,
    brand_id: null,
    is_active: true,
    ...overrides,
  };
}

/** A `manual` Shopee row of GET /live-qc/channels. */
export function shopeeRow(
  userId: number,
  name: string,
  overrides: Partial<BackendChannel> = {},
): BackendChannel {
  return {
    ...tiktokRow('', overrides),
    id: `id-${userId}`,
    platform: Platform.SHOPEE,
    name,
    shopee_user_id: userId,
    ...overrides,
  };
}

/** The channels.json a data folder holds after a sync of `ADMIN_ACCESS`, so an app starts with these channels. */
export const channelsFile = (
  items: BackendChannel[],
  owner: number = ADMIN_ACCESS.user_id,
): { user_id: number; items: BackendChannel[] } => ({ user_id: owner, items });
