import { API_PREFIX, FRAME_ROUTE, SHOPS_ROUTE } from '../../../common/constants/app.constants';
import { LiveKindVerdict } from '../../../common/live-kind/live-kind';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { LiveCart } from '../../cart';
import { DetectionSnapshot, liveAudio } from '../../detection-state';
import { ScheduleDto } from '../dtos/schedule.dto';
import { SessionInfoDto } from '../dtos/session-info.dto';
import { ShopConfigDto } from '../dtos/shop-config.dto';
import { ShopDetailDto } from '../dtos/shop-detail.dto';
import { ShopRowDto } from '../dtos/shop-row.dto';
import { Channel } from '../models/channel.model';
import { CookieStore } from '../models/cookie-store.model';
import { isPythonTruthy, pythonStr } from '../../../common/utils/python-values';

/** The row of a channel, with the detection state of its job (idle without one). */
export function toShopRow(
  shop: Channel,
  cookies: CookieStore,
  detection: DetectionSnapshot,
  kind: LiveKindVerdict,
  cart: LiveCart | null = null,
): ShopRowDto {
  return {
    key: shop.key,
    platform: shop.platform,
    label: shop.label,
    source: shop.source,
    channel_id: shop.channelId,
    status: detection.status,
    job_state: detection.jobState,
    attempts: detection.attempts,
    message: null,
    reason_code: detection.reasonCode,
    checked_at: detection.checkedAt,
    live_since: detection.liveSince,
    next_check_at: detection.nextCheckAt,
    frame_url: frameUrl(shop.key, detection),
    cookie_set: hasStoredCookie(shop, cookies),
    title: detection.title,
    live_kind: kind.kind,
    live_kind_by: kind.by,
    cart,
    audio: liveAudio(detection),
  };
}

/** What a backend channel adds to its row; manual and brand TikTok channels have none. */
export interface BackendDetailParts {
  session: SessionInfoDto | null;
  schedules: ScheduleDto[];
  onAirScheduleId: string | null;
}

export function toShopDetail(
  shop: Channel,
  cookies: CookieStore,
  detection: DetectionSnapshot,
  kind: LiveKindVerdict,
  backend?: BackendDetailParts,
  cart: LiveCart | null = null,
): ShopDetailDto {
  return {
    ...toShopRow(shop, cookies, detection, kind, cart),
    config: toShopConfig(shop),
    session: backend?.session ?? null,
    schedules: backend?.schedules ?? [],
    on_air_schedule_id: backend?.onAirScheduleId ?? null,
  };
}

/** Versioned by the frame time, so a viewer reloads the image when a new frame lands. */
function frameUrl(key: string, detection: DetectionSnapshot): string | null {
  if (detection.framePath === null || detection.frameAtMs === null) return null;
  return `/${API_PREFIX}/${SHOPS_ROUTE}/${encodeURIComponent(key)}/${FRAME_ROUTE}?t=${detection.frameAtMs}`;
}

/** Only a manual Shopee channel uses a cookie stored on this machine. */
function hasStoredCookie({ source, platform, userId }: Channel, cookies: CookieStore): boolean {
  return (
    source === ShopSource.MANUAL &&
    platform === Platform.SHOPEE &&
    isPythonTruthy(userId) &&
    isPythonTruthy(cookies[pythonStr(userId)])
  );
}

function toShopConfig({
  platform,
  source,
  name,
  username,
  userId,
  shopId,
}: Channel): ShopConfigDto {
  if (source === ShopSource.BACKEND) {
    return withoutUndefined({ platform, name });
  }
  return withoutUndefined({ platform, username, name, user_id: userId, shop_id: shopId });
}

function withoutUndefined(config: ShopConfigDto): ShopConfigDto {
  return Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== undefined),
  ) as ShopConfigDto;
}
