import {
  ASPECT_RATIO_VALUES,
  TILE_CAPTION_HEIGHT_PX,
} from '../constants/layout-settings.constants';
import { LayoutSettings } from '../models/layout-settings.model';

export interface GridSize {
  rows: number;
  columns: number;
}

/**
 * `dimensions` of mpv_layout.py: a side set in the settings is kept, a side left at 0 grows to fit
 * `count`; with both at 0, the column count that shows the biggest video of the configured aspect
 * in a `width` x `height` area (the fewest columns on a tie).
 */
export function gridDimensions(
  count: number,
  settings: Pick<LayoutSettings, 'rows' | 'columns' | 'gap' | 'aspect'>,
  width: number,
  height: number,
): GridSize {
  const { rows, columns, gap, aspect } = settings;
  const tiles = Math.max(count, 1);
  if (rows && columns) return { rows, columns };
  if (columns) return { rows: Math.ceil(tiles / columns), columns };
  if (rows) return { rows, columns: Math.ceil(tiles / rows) };
  const videoWidth = (cols: number): number => {
    const r = Math.ceil(tiles / cols);
    const cellWidth = (width - gap * cols) / cols;
    const cellHeight = (height - gap * r) / r - TILE_CAPTION_HEIGHT_PX;
    return Math.min(cellWidth, cellHeight * ASPECT_RATIO_VALUES[aspect]);
  };
  let best = 1;
  for (let cols = 2; cols <= tiles; cols++) if (videoWidth(cols) > videoWidth(best)) best = cols;
  return { rows: Math.ceil(tiles / best), columns: best };
}

/**
 * `MpvLayout.view` of mpv_layout.py, shared by the wall and the mpv window: live tiles first (input
 * order within each group), only live ones with `live_only`, tiles past rows x columns not visible.
 */
export function arrangeTiles<T extends { live: boolean }>(
  tiles: readonly T[],
  settings: Pick<LayoutSettings, 'rows' | 'columns' | 'gap' | 'aspect' | 'live_only'>,
  size: { width: number; height: number },
): GridSize & { tiles: (T & { visible: boolean })[] } {
  const ordered = [...tiles.filter((t) => t.live), ...tiles.filter((t) => !t.live)];
  const listed = settings.live_only ? ordered.filter((t) => t.live) : ordered;
  const grid = gridDimensions(listed.length, settings, size.width, size.height);
  return {
    ...grid,
    tiles: listed.map((t, index) => ({ ...t, visible: index < grid.rows * grid.columns })),
  };
}
