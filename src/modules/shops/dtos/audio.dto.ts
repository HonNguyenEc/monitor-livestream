import { ApiProperty } from '@nestjs/swagger';

import { AudioState } from '../../../common/enums/audio-state.enum';

export class AudioDto {
  @ApiProperty({ enum: AudioState, enumName: 'AudioState' })
  state: AudioState;
  /** Mean (RMS) level over the measurement window in dBFS, -120 at the lowest; null when the state is `unknown`. */
  mean_db: number | null;
  /** Highest peak over the same window in dBFS (0 is full scale); null when the state is `unknown`. */
  peak_db: number | null;
  /** Time of the last measurement; of the last attempt while the state is `unknown`. */
  checked_at: string;
}
