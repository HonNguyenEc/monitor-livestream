import { ApiProperty } from '@nestjs/swagger';

import { LiveKind } from '../../../common/enums/live-kind.enum';

export class LayoutTileDto {
  key: string;
  label: string;
  live: boolean;
  /** False when the tile does not fit in rows × columns. */
  visible: boolean;
  /** Title of the live the job last resolved; null without one, and cleared when the job finds the channel not live. */
  title: string | null;
  @ApiProperty({ enum: LiveKind, enumName: 'LiveKind', nullable: true })
  live_kind: LiveKind | null;
  /** What decided `live_kind`: `schedule`, the id of the AI title rule, or `title` when no rule matched. */
  live_kind_by: string | null;
}
