import { Injectable } from '@nestjs/common';

import { AspectRatio } from '../../../common/enums/aspect-ratio.enum';
import { Detector } from '../../../common/enums/detector.enum';
import { ClusterWindowService } from '../../cluster-window';
import { DetectionService } from '../../detection';
import { gridDimensions, LayoutSettings, LayoutSettingsStore } from '../../settings';
import { DetectionStateStore } from '../../detection-state';
import { Channel, ChannelDirectory } from '../../shops';
import { LayoutSnapshotDto } from '../dtos/layout-snapshot.dto';
import { UpdateLayoutDto } from '../dtos/update-layout.dto';
import { layoutTiles } from '../utils/layout-tiles';
import { WorkAreaProvider } from './work-area.provider';

@Injectable()
export class LayoutService {
  constructor(
    private readonly directory: ChannelDirectory,
    private readonly detectionStore: DetectionStateStore,
    private readonly settingsStore: LayoutSettingsStore,
    private readonly detection: DetectionService,
    private readonly workArea: WorkAreaProvider,
    private readonly clusterWindow: ClusterWindowService,
  ) {}

  async snapshot(): Promise<LayoutSnapshotDto> {
    const [channels, settings] = await Promise.all([
      this.directory.channels(),
      this.settingsStore.get(),
    ]);
    return this.toSnapshot(channels, settings);
  }

  /** As `view` and `snapshot` of mpv_layout.py: tiles past `rows` x `columns` are not visible. */
  private toSnapshot(channels: Channel[], settings: LayoutSettings): LayoutSnapshotDto {
    const screen = this.workArea.get();
    const { x, y, width, height } = settings;
    const area = width && height ? { x, y, width, height } : screen;
    const ordered = layoutTiles(channels, this.detectionStore, settings.live_only);
    // Python sizes the grid on the mpv window once it has reported its client area.
    const box = this.clusterWindow.clientSize() ?? area;
    const grid = gridDimensions(ordered.length, settings, box.width, box.height);
    return {
      settings,
      screen,
      area,
      aspects: Object.values(AspectRatio),
      detectors: Object.values(Detector),
      ...grid,
      tiles: ordered.map((tile, index) => ({ ...tile, visible: index < grid.rows * grid.columns })),
    };
  }

  // The channels are read first: a failing read must leave the settings untouched.
  async update(body: UpdateLayoutDto): Promise<LayoutSnapshotDto> {
    const channels = await this.directory.channels();
    const { previous, next: settings } = await this.settingsStore.update(body);
    if (previous.detector !== settings.detector || previous.show_mpv !== settings.show_mpv) {
      await this.detection.restartActive();
    }
    return this.toSnapshot(channels, settings);
  }
}
