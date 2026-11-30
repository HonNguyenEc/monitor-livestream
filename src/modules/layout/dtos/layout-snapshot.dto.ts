import { AspectRatio } from '../../../common/enums/aspect-ratio.enum';
import { Detector } from '../../../common/enums/detector.enum';
import { LayoutSettingsDto } from './layout-settings.dto';
import { LayoutTileDto } from './layout-tile.dto';
import { ScreenAreaDto } from './screen-area.dto';

export class LayoutSnapshotDto {
  settings: LayoutSettingsDto;
  /** The primary screen's work area (minus the taskbar) in physical pixels, read when the service starts. */
  screen: ScreenAreaDto;
  /** The settings' x, y, width and height when width and height are set, otherwise the screen. */
  area: ScreenAreaDto;
  aspects: AspectRatio[];
  detectors: Detector[];
  /** Grid size: a side set in the settings, or one computed from the tile count and the area. */
  rows: number;
  columns: number;
  tiles: LayoutTileDto[];
}
