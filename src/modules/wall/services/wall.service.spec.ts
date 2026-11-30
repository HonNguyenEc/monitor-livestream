import { DetectionService } from '../../detection';
import { LayoutService } from '../../layout';
import { ChannelDirectory } from '../../shops';
import { WallService } from './wall.service';

const tile = (key: string, live: boolean, visible = true): Record<string, unknown> => ({
  key,
  label: key,
  live,
  visible,
  title: null,
  live_kind: null,
  live_kind_by: null,
});

describe('WallService.wall', () => {
  it('lists live tiles only, in the layout order, with the resolved URL', async () => {
    const layout = {
      snapshot: () =>
        Promise.resolve({
          settings: {
            rows: 0,
            columns: 0,
            gap: 4,
            aspect: '9:16',
            live_only: false,
            detector: 'mpv',
          },
          tiles: [tile('a', true), tile('b', false), tile('c', true, false), tile('d', false)],
        }),
    } as unknown as LayoutService;
    const detection = { streamUrl: (key: string) => `url-${key}` } as unknown as DetectionService;
    const service = new WallService({} as ChannelDirectory, layout, detection);

    const { tiles } = await service.wall();

    expect(tiles.map((t) => [t.key, t.visible, t.url])).toEqual([
      ['a', true, 'url-a'],
      ['c', false, 'url-c'],
    ]);
  });
});
