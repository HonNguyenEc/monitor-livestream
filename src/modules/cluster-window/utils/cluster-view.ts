import { Detector } from '../../../common/enums/detector.enum';
import { LiveKind } from '../../../common/enums/live-kind.enum';
import { arrangeTiles, LayoutSettings } from '../../settings';
import {
  LIVE_CAPTION_PREFIX,
  LIVE_KIND_BADGE,
  WAITING_CAPTION_PREFIX,
} from '../constants/cluster-window.constants';
import { ClusterView } from '../models/cluster-window-messages';

export interface JoinedTile {
  key: string;
  label: string;
  live: boolean;
  kind: LiveKind | null;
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
  const { rows, columns, tiles: arranged } = arrangeTiles(joined, settings, size);
  const tiles = arranged.map((t) => ({
    key: t.key,
    caption: `${t.live ? LIVE_CAPTION_PREFIX : WAITING_CAPTION_PREFIX}${t.label}`,
    live: t.live,
    visible: t.visible,
    badge: t.kind ? LIVE_KIND_BADGE[t.kind] : '',
    badge_ai: t.kind === LiveKind.AI,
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
