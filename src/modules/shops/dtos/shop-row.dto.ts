import { ApiProperty } from '@nestjs/swagger';

import { LiveKind } from '../../../common/enums/live-kind.enum';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { AudioDto } from './audio.dto';
import { CartDto } from './cart.dto';

export class ShopRowDto {
  key: string;
  platform: Platform;
  label: string;
  @ApiProperty({ enum: ShopSource, enumName: 'ShopSource' })
  source: ShopSource;
  /** Id of the backend channel-table row (PATCH / DELETE /live-qc/channels/{id}); null for brand_tiktok and backend rows. */
  channel_id: string | null;
  status: LiveStatus;
  job_state: JobState;
  attempts: number;
  message: string | null;
  @ApiProperty({ enum: ReasonCode, enumName: 'ReasonCode', nullable: true })
  reason_code: ReasonCode | null;
  checked_at: string | null;
  live_since: string | null;
  /** When the next attempt starts, while `job_state` is `waiting`; null otherwise. */
  next_check_at: string | null;
  /** Null until the first frame of this channel is captured; the same rule for every channel. */
  frame_url: string | null;
  /** Manual Shopee rows: a Seller Center cookie is stored on this machine for the row's user id; false for every other row. */
  cookie_set: boolean;
  /** Title of the live the running job last resolved; null without one, and cleared when the job finds the channel not live. */
  title: string | null;
  @ApiProperty({ enum: LiveKind, enumName: 'LiveKind', nullable: true })
  live_kind: LiveKind | null;
  /** What decided `live_kind`: `schedule`, the id of the AI title rule, or `title` when no rule matched. */
  live_kind_by: string | null;
  /** Cart and pinned product of the live; null when the channel is not checked (Live cart). */
  @ApiProperty({ type: CartDto, nullable: true })
  cart: CartDto | null;
  /** Sound level of the live at the last check; null when not measured (Audio level). */
  @ApiProperty({ type: AudioDto, nullable: true })
  audio: AudioDto | null;
}
