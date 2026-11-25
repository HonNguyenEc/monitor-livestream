import { AspectRatio } from '../../../common/enums/aspect-ratio.enum';
import { Detector } from '../../../common/enums/detector.enum';
import { LayoutSettings } from '../models/layout-settings.model';

export const LAYOUT_FILE = 'mpv_layout.json';
// The Python tool writes mpv_layout.json with indent=2.
export const LAYOUT_FILE_INDENT = 2;

/** Same values as DEFAULTS in livestream_qc/mpv_layout.py, except `show_mpv`, which is `false` (see below). */
export const DEFAULT_LAYOUT_SETTINGS: Readonly<LayoutSettings> = Object.freeze({
  enabled: true,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  rows: 0,
  columns: 0,
  gap: 4,
  aspect: AspectRatio.PORTRAIT,
  live_only: false,
  ontop: false,
  detector: Detector.MPV,
  // Python defaults to true; operators watch on the browser wall, and a hidden player costs no window.
  show_mpv: false,
  audio_silent_mean_db: -60,
  audio_clipping_peak_db: -1,
});

export const COORDINATE_RANGE = { min: -20000, max: 20000 };
export const SIZE_RANGE = { min: 0, max: 20000 };
export const GRID_RANGE = { min: 0, max: 12 };
export const GAP_RANGE = { min: 0, max: 100 };
/** dBFS: -120 is the floor of the reported scale; above -30 quiet speech would count as silent. */
export const AUDIO_SILENT_MEAN_RANGE = { min: -120, max: -30 };
/** dBFS: 0 is full scale; below -20 ordinary levels would count as clipping. */
export const AUDIO_CLIPPING_PEAK_RANGE = { min: -20, max: 0 };
/** A width under the first or a height under the second is unusable; both sizes then reset to 0 (the full work area). */
export const MIN_WINDOW_WIDTH = 200;
export const MIN_WINDOW_HEIGHT = 150;

export const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Width over height of a video of each aspect. */
export const ASPECT_RATIO_VALUES: Readonly<Record<AspectRatio, number>> = {
  [AspectRatio.PORTRAIT]: 9 / 16,
  [AspectRatio.LANDSCAPE]: 16 / 9,
  [AspectRatio.CLASSIC]: 3 / 4,
  [AspectRatio.SQUARE]: 1,
};

/** Px of the channel-name bar above each player in the cluster window. */
export const TILE_CAPTION_HEIGHT_PX = 22;
