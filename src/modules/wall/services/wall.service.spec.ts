import { CartPoller } from '../../cart';
import { AudioState } from '../../../common/enums/audio-state.enum';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { DetectionStateStore } from '../../detection-state';
import { CartState } from '../../../common/enums/cart-state.enum';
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
  it('lists live tiles that have a stream only, in the layout order, with the resolved URL', async () => {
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
          tiles: [
            tile('a', true),
            tile('b', false),
            tile('c', true, false),
            tile('d', false),
            tile('e', true),
          ],
        }),
    } as unknown as LayoutService;
    const detection = {
      streamUrl: (key: string) => (key === 'e' ? null : `url-${key}`),
    } as unknown as DetectionService;
    const cart = {
      get: (key: string) =>
        key === 'a' ? { state: CartState.MISSING_ITEMS, pinned_item_name: 'Serum' } : null,
    } as unknown as CartPoller;
    const states = new DetectionStateStore();
    states.update('a', {
      jobState: JobState.PLAYING,
      status: LiveStatus.LIVE,
      audio: { state: AudioState.SILENT, mean_db: -80, checked_at: 'now' },
    });
    states.update('c', {
      jobState: JobState.STOPPED,
      audio: { state: AudioState.OK, mean_db: -3, checked_at: 'now' },
    });
    const service = new WallService({} as ChannelDirectory, layout, detection, cart, states);

    const { tiles } = await service.wall();

    expect(tiles.map((t) => [t.key, t.visible, t.url])).toEqual([
      ['a', true, 'url-a'],
      ['c', false, 'url-c'],
    ]);
    expect(tiles.map((t) => t.audio_state)).toEqual([AudioState.SILENT, null]);
    expect(tiles.map((t) => t.audio_mean_db)).toEqual([-80, null]);
    expect(tiles.map((t) => [t.cart_state, t.pinned_item_name])).toEqual([
      [CartState.MISSING_ITEMS, 'Serum'],
      [null, null],
    ]);
  });
});
