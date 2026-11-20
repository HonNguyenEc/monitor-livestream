import { Detector } from '../../../common/enums/detector.enum';
import { gridDimensions, LayoutSettings } from '../../settings';
import { LIVE_CAPTION_PREFIX, WAITING_CAPTION_PREFIX } from '../constants/cluster-window.constants';
import { ClusterView } from '../models/cluster-window-messages';

export interface JoinedTile {
  key: string;
  label: string;
  live: boolean;
}

/** Shown mpv players draw into the window: the mpv detector, `show_mpv` and the grid window all on. */
export function wantsWindow({
  detector,
  show_mpv,
  enabled,
}: Pick<LayoutSettings, 'detector' | 'show_mpv' | 'enabled'>): boolean {
  return detector === Detector.MPV && show_mpv && enabled;
}

/**
 * `MpvLayout.view` and the visibility rule of `ContainerWindow._draw` in mpv_layout.py: live tiles
 * first (join order within each group), only live ones with `live_only`, tiles past rows × columns
 * not visible, and the window shown only while `wantsWindow` holds and a tile is visible.
 */
export function clusterView(
  joined: readonly JoinedTile[],
  settings: LayoutSettings,
  size: { width: number; height: number },
): ClusterView {
  const ordered = [...joined.filter((t) => t.live), ...joined.filter((t) => !t.live)];
  const listed = settings.live_only ? ordered.filter((t) => t.live) : ordered;
  const { rows, columns } = gridDimensions(listed.length, settings, size.width, size.height);
  const tiles = listed.map((t, index) => ({
    key: t.key,
    caption: `${t.live ? LIVE_CAPTION_PREFIX : WAITING_CAPTION_PREFIX}${t.label}`,
    live: t.live,
    visible: index < rows * columns,
  }));
  const { x, y, width, height, gap, ontop } = settings;
  return {
    type: 'view',
    show: wantsWindow(settings) && tiles.some((t) => t.visible),
    ontop,
    x,
    y,
    width,
    height,
    rows,
    columns,
    gap,
    tiles,
  };
}
