import { LiveStatus } from '../../../common/enums/live-status.enum';
import { BackendSyncStore } from '../../backend';
import { DetectionStateStore, isJobRunning } from '../../detection-state';
import { Channel } from '../../shops';
import { LayoutTileDto } from '../dtos/layout-tile.dto';

/** The wall tiles before `arrangeTiles`: only channels whose job runs, in the order their jobs started (the store keeps that order). */
export function layoutTiles(
  channels: readonly Channel[],
  store: DetectionStateStore,
  backend: Pick<BackendSyncStore, 'liveKind'>,
): Omit<LayoutTileDto, 'visible'>[] {
  const byKey = new Map<string, Channel>();
  for (const channel of channels) if (!byKey.has(channel.key)) byKey.set(channel.key, channel);
  const tiles: Omit<LayoutTileDto, 'visible'>[] = [];
  for (const key of store.keys()) {
    const channel = byKey.get(key);
    const snapshot = store.get(key);
    if (!channel || !isJobRunning(snapshot)) continue;
    const { kind, by } = backend.liveKind(channel.scheduleBrandId, snapshot.title);
    tiles.push({
      key,
      label: channel.label,
      live: snapshot.status === LiveStatus.LIVE,
      title: snapshot.title,
      live_kind: kind,
      live_kind_by: by,
    });
  }
  return tiles;
}
