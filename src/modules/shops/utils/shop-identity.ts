import { createHash } from 'node:crypto';

import { Platform } from '../../../common/enums/platform.enum';
import {
  BACKEND_IDENT_PREFIX,
  BRAND_HASH_ALGORITHM,
  BRAND_HASH_LENGTH,
  KEY_REPLACEMENT,
  KEY_SEPARATOR,
  KEY_UNSAFE_CHARACTERS,
} from '../constants/shops.constants';
import { textOf } from '../../../common/utils/text-of';

const PLATFORMS: readonly string[] = Object.values(Platform);

/** The platform in lower case, or null for a value the service cannot monitor. */
export function toPlatform(value: unknown): Platform | null {
  const platform = textOf(value).toLowerCase();
  return PLATFORMS.includes(platform) ? (platform as Platform) : null;
}

// The `u` flag replaces a character outside the BMP with one `_`, as Python does, not two.
export function sanitizeKeyPart(ident: string): string {
  return ident.replace(KEY_UNSAFE_CHARACTERS, KEY_REPLACEMENT);
}

const keyOf = (platform: Platform, ident: string): string =>
  platform + KEY_SEPARATOR + sanitizeKeyPart(ident);

export const tiktokKey = (username: string): string => keyOf(Platform.TIKTOK, username);

/** A manual Shopee row is keyed by its user id: always present, unique, and a rename never moves it. */
export const shopeeKey = (userId: number): string => keyOf(Platform.SHOPEE, String(userId));

// Shopee Open API channels are keyed by a brand_id hash: the key shows up in URLs, file names and logs.
export function backendKey(brandId: string): string {
  const hash = createHash(BRAND_HASH_ALGORITHM)
    .update(brandId, 'utf8')
    .digest('hex')
    .slice(0, BRAND_HASH_LENGTH);
  return keyOf(Platform.SHOPEE, BACKEND_IDENT_PREFIX + hash);
}
