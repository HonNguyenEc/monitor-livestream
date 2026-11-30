import { LiveKind } from '../../../common/enums/live-kind.enum';
import { Detector } from '../../../common/enums/detector.enum';
import { LayoutSettings } from '../../settings';
import { DEFAULT_LAYOUT_SETTINGS } from '../../settings/constants/layout-settings.constants';
import { clusterView, JoinedTile } from './cluster-view';

const SIZE = { width: 1920, height: 1032 };
const settings = (changes: Partial<LayoutSettings> = {}): LayoutSettings => ({
  ...DEFAULT_LAYOUT_SETTINGS,
  show_mpv: true,
  ...changes,
});
const tile = (key: string, live: boolean, kind: LiveKind | null = null): JoinedTile => ({
  key,
  label: `Shop ${key}`,
  live,
  kind,
});

describe('clusterView', () => {
  it('puts live tiles first, keeps join order in each group, and captions them as Python does', () => {
    const view = clusterView(
      [tile('a', false), tile('b', true), tile('c', false)],
      settings(),
      SIZE,
    );

    expect(view.tiles.map((t) => t.key)).toEqual(['b', 'a', 'c']);
    expect(view.tiles[0].caption).toBe('●  LIVE   Shop b');
    expect(view.tiles[1].caption).toBe('○  chờ live   Shop a');
    expect(view.show).toBe(true);
  });

  it('badges a tile whose live kind is known', () => {
    const view = clusterView(
      [tile('a', true, LiveKind.AI), tile('b', true, LiveKind.HUMAN), tile('c', true)],
      settings(),
      SIZE,
    );

    expect(view.tiles.map((t) => [t.badge, t.badge_ai])).toEqual([
      ['AI', true],
      ['Người', false],
      ['', false],
    ]);
  });

  it('lists only live tiles with live_only', () => {
    const view = clusterView(
      [tile('a', false), tile('b', true)],
      settings({ live_only: true }),
      SIZE,
    );

    expect(view.tiles.map((t) => t.key)).toEqual(['b']);
  });

  it('hides the tiles past a fixed grid', () => {
    const view = clusterView(
      [tile('a', true), tile('b', true), tile('c', true)],
      settings({ rows: 1, columns: 2 }),
      SIZE,
    );

    expect(view.tiles.map((t) => t.visible)).toEqual([true, true, false]);
    expect(view).toMatchObject({ rows: 1, columns: 2 });
  });

  it('sizes an auto grid on the given client area', () => {
    // 6 portrait tiles in 1920x1032 is 1 x 6 in Python's dimensions().
    const view = clusterView(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => tile(k, true)),
      settings(),
      SIZE,
    );

    expect(view).toMatchObject({ rows: 1, columns: 6 });
  });

  it.each([
    ['no tile', [], settings()],
    ['show_mpv off', [tile('a', true)], settings({ show_mpv: false })],
    ['the FFmpeg detector', [tile('a', true)], settings({ detector: Detector.FFMPEG })],
    ['the grid window off', [tile('a', true)], settings({ enabled: false })],
    ['only a non-live tile under live_only', [tile('a', false)], settings({ live_only: true })],
  ])('is hidden with %s', (_case, joined, layout) => {
    expect(clusterView(joined, layout, SIZE).show).toBe(false);
  });

  it('carries the saved place, gap and on-top flag', () => {
    const view = clusterView(
      [tile('a', true)],
      settings({ x: 10, y: 20, width: 800, height: 600, gap: 6, ontop: true }),
      SIZE,
    );

    expect(view).toMatchObject({ x: 10, y: 20, width: 800, height: 600, gap: 6, ontop: true });
  });
});
