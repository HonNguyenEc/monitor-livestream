import { maskId } from '../../../common/utils/mask';
import { Platform } from '../../../common/enums/platform.enum';
import {
  BackendSchedule,
  BackendSessionInfo,
  BackendSyncStore,
  DEFAULT_SCHEDULE_PLATFORM,
} from '../../backend';
import { ScheduleDto } from '../dtos/schedule.dto';
import { SessionInfoDto } from '../dtos/session-info.dto';
import { Channel } from '../models/channel.model';
import { BackendDetailParts } from './shop-view';
import { toPlatform } from './shop-identity';

export function backendDetailParts(store: BackendSyncStore, channel: Channel): BackendDetailParts {
  const brandId = channel.brandId ?? '';
  const session = store.sessionOf(brandId);
  return {
    session: session && toSessionInfo(session),
    schedules: store.schedulesOf(brandId).map(toScheduleDto),
    onAirScheduleId: store.onAirSchedule(brandId)?.scheduleId ?? null,
  };
}

function toSessionInfo(session: BackendSessionInfo): SessionInfoDto {
  return {
    session_id: session.sessionId,
    shopee_status: session.shopeeStatus,
    is_live: session.isLive,
    title: session.title,
    share_url: session.shareUrl,
    expires_at: session.expiresAt,
    source: session.source,
    schedule_id: session.scheduleId,
    checked_at: session.checkedAt,
  };
}

// No account id; the session id is masked, as the page may show it.
function toScheduleDto(row: BackendSchedule): ScheduleDto {
  return {
    schedule_id: row.scheduleId,
    platform: schedulePlatform(row.platform),
    scheduled_at: row.scheduledAt,
    expected_end_at: row.expectedEndAt,
    status: row.status,
    status_label: row.statusLabel,
    schedule_status: row.scheduleStatus,
    session_id: maskId(row.sessionId),
  };
}

/** The backend's own value, or the platform it assumes when the row has none or one we do not monitor. */
function schedulePlatform(value: string | null): Platform {
  return toPlatform(value) ?? DEFAULT_SCHEDULE_PLATFORM;
}
