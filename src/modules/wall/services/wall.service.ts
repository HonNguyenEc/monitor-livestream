import { Injectable } from '@nestjs/common';

import { CartPoller } from '../../cart';
import { DetectionService } from '../../detection';
import { DetectionStateStore, liveAudio } from '../../detection-state';
import { LayoutService } from '../../layout';
import { ChannelDirectory } from '../../shops';
import { WallRefreshResponseDto } from '../dtos/wall-refresh-response.dto';
import { WallResponseDto } from '../dtos/wall-response.dto';

@Injectable()
export class WallService {
  constructor(
    private readonly directory: ChannelDirectory,
    private readonly layoutService: LayoutService,
    private readonly detection: DetectionService,
    private readonly cart: CartPoller,
    private readonly detectionState: DetectionStateStore,
  ) {}

  /** Reads only: lists live channels, each with the URL its job last resolved, never a new resolve. */
  async wall(): Promise<WallResponseDto> {
    const { settings, tiles } = await this.layoutService.snapshot();
    const { rows, columns, gap, aspect, live_only, detector } = settings;
    return {
      settings: { rows, columns, gap, aspect, live_only },
      detector,
      tiles: tiles
        .filter((tile) => tile.live && this.detection.streamUrl(tile.key) !== null)
        .map((tile) => {
          const cart = this.cart.get(tile.key);
          const audio = liveAudio(this.detectionState.get(tile.key));
          return {
            ...tile,
            url: this.detection.streamUrl(tile.key),
            cart_state: cart?.state ?? null,
            pinned_item_name: cart?.pinned_item_name ?? null,
            audio_state: audio?.state ?? null,
            audio_mean_db: audio?.mean_db ?? null,
          };
        }),
    };
  }

  async refresh(key: string): Promise<WallRefreshResponseDto> {
    return { url: await this.detection.refreshStream(await this.directory.require(key)) };
  }
}
