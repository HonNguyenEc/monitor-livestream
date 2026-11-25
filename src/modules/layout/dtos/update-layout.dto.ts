import { ApiHideProperty, PartialType } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';

import { LayoutSettingsDto } from './layout-settings.dto';

export class UpdateLayoutDto extends PartialType(LayoutSettingsDto) {
  /** Retired setting: still accepted from older clients (the pipe forbids unknown keys) and ignored. */
  @ApiHideProperty()
  @IsOptional()
  audio_clipping_peak_db?: unknown;
}
