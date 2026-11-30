import { isPlainObject } from '../../../common/utils/is-plain-object';
import { BackendAnswerError } from '../errors/backend-answer.error';
import { BackendBrand } from '../models/backend-brand.model';
import { BackendSchedule } from '../models/backend-schedule.model';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { BackendChannel } from '../models/backend-channel.model';
import { PlayUrlAnswer } from '../models/play-url-answer.model';
import { SessionCartAnswer } from '../models/session-cart-answer.model';
import {
  MSG_BRANDS,
  MSG_BRAND_ID,
  MSG_BOARD,
  MSG_CHANNELS,
  MSG_PLAY_URL,
  MSG_SESSION_CART,
} from '../constants/backend.constants';
import { textOf } from '../../../common/utils/text-of';

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** A brand id as text: ids are strings or integers, whichever the answer uses; anything else is ''. */
function idText(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : '';
}

function brandId(value: unknown): string {
  const id = idText(value);
  if (!id) throw new BackendAnswerError(MSG_BRAND_ID);
  return id;
}

// Code-unit order, as Python compares the ISO strings.
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** The brands connected to the Shopee Open API; other brands are not monitored. Throws BackendAnswerError. */
export function readBrands(answer: unknown): BackendBrand[] {
  if (!Array.isArray(answer) || !answer.every(isPlainObject)) {
    throw new BackendAnswerError(MSG_BRANDS);
  }
  return answer
    .filter((brand) => brand.is_connect_shopee === true)
    .map((brand) => {
      const id = brandId(brand.id);
      return { id, name: textOf(brand.name) || id };
    });
}

const PLATFORMS: readonly unknown[] = Object.values(Platform);
const CHANNEL_SOURCES: readonly unknown[] = [ShopSource.MANUAL, ShopSource.BRAND_TIKTOK];

function nullableId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * The active channel rows `{items}` of GET /live-qc/channels. A row the service cannot monitor (unknown
 * source or platform, a TikTok row without a username, a Shopee row without a user id) is skipped, not
 * an error. Throws BackendAnswerError when the answer itself is not the documented shape.
 */
export function readChannels(answer: unknown): BackendChannel[] {
  const items = isPlainObject(answer) ? (answer.items ?? []) : null;
  if (!Array.isArray(items) || !items.every(isPlainObject)) {
    throw new BackendAnswerError(MSG_CHANNELS);
  }
  const channels: BackendChannel[] = [];
  for (const item of items) {
    const { source, platform } = item;
    const username = textOf(item.username).trim();
    const shopeeUserId = nullableId(item.shopee_user_id);
    const monitorable =
      CHANNEL_SOURCES.includes(source) &&
      PLATFORMS.includes(platform) &&
      item.is_active !== false &&
      (platform === Platform.TIKTOK ? username !== '' : shopeeUserId !== null);
    if (!monitorable) continue;
    channels.push({
      source: source as BackendChannel['source'],
      id: idText(item.id) || null,
      platform: platform as Platform,
      name: textOf(item.name),
      username,
      shopee_user_id: shopeeUserId,
      shopee_shop_id: nullableId(item.shopee_shop_id),
      brand_id: idText(item.brand_id) || null,
      is_active: true,
    });
  }
  return channels;
}

/** Board rows with a brand and a schedule id, grouped by brand id, each group sorted by `scheduled_at` as text (ISO strings). Throws BackendAnswerError. */
export function readBoard(answer: unknown): Map<string, BackendSchedule[]> {
  const items = isPlainObject(answer) ? (answer.items ?? []) : null;
  if (!Array.isArray(items) || !items.every(isPlainObject)) {
    throw new BackendAnswerError(MSG_BOARD);
  }
  const byBrand = new Map<string, BackendSchedule[]>();
  for (const item of items) {
    const row: BackendSchedule = {
      scheduleId: textOf(item.schedule_id),
      platform: nullableText(item.platform),
      sessionId: textOf(item.session_id),
      scheduledAt: nullableText(item.scheduled_at),
      expectedEndAt: nullableText(item.expected_end_at),
      status: nullableText(item.status),
      statusLabel: nullableText(item.status_label),
      scheduleStatus: nullableText(item.schedule_status),
    };
    const brand = idText(item.brand_id);
    if (!brand || !row.scheduleId) continue;
    byBrand.set(brand, [...(byBrand.get(brand) ?? []), row]);
  }
  for (const rows of byBrand.values()) {
    rows.sort((a, b) => compareText(a.scheduledAt ?? '', b.scheduledAt ?? ''));
  }
  return byBrand;
}

/** Throws BackendAnswerError. */
export function readPlayUrl(answer: unknown): PlayUrlAnswer {
  if (!isPlainObject(answer)) {
    throw new BackendAnswerError(MSG_PLAY_URL);
  }
  return {
    sessionId: textOf(answer.session_id),
    shopeeStatus: typeof answer.shopee_status === 'number' ? answer.shopee_status : null,
    isLive: answer.is_live === true,
    title: nullableText(answer.title),
    shareUrl: nullableText(answer.share_url),
    playUrl: textOf(answer.play_url),
    expiresAt: nullableText(answer.expires_at),
  };
}

function idList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(idText).filter(Boolean) : [];
}

/** Throws BackendAnswerError. */
export function readSessionCart(answer: unknown): SessionCartAnswer {
  if (!isPlainObject(answer)) {
    throw new BackendAnswerError(MSG_SESSION_CART);
  }
  const count = answer.cart_count;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    throw new BackendAnswerError(MSG_SESSION_CART);
  }
  return {
    isLive: answer.is_live === true,
    cartCount: count,
    pinnedItemId: idText(answer.pinned_item_id) || null,
    pinnedItemName: nullableText(answer.pinned_item_name),
    missingItemIds: idList(answer.missing_item_ids),
    extraItemIds: idList(answer.extra_item_ids),
    compared: answer.compared === true,
    checkedAt: nullableText(answer.checked_at),
  };
}
