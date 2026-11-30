import { Detector } from '../../../common/enums/detector.enum';
import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { DetectionStateStore } from '../../detection-state';
import { ResolveFailureCode } from '../../resolvers/enums/resolve-failure-code.enum';
import { failed, ResolveResult } from '../../resolvers/models/resolve-result.model';
import { Channel } from '../../shops';
import { DetectorEnd, DetectorRun, FrameDetector } from '../detectors/frame-detector.interface';
import { JobContext } from '../models/job-context.model';
import { DetectionJob } from './detection-job';

export const FRAME_PATH = 'C:/data/runtime/frames/k/latest.jpg';
export const STREAM = 'https://cdn.example/live.flv';
export const NOT_LIVE = failed(ResolveFailureCode.NOT_LIVE, 'off');
export const SECOND = 1000;

export const tiktok: Channel = {
  key: 'tiktok_a',
  platform: Platform.TIKTOK,
  source: ShopSource.MANUAL,
  channelId: null,
  label: 'a',
  username: 'a',
};
export const shopee: Channel = { ...tiktok, key: 'shopee_a', platform: Platform.SHOPEE, userId: 7 };
export const backend: Channel = { ...shopee, key: 'shopee_api_x', source: ShopSource.BACKEND };

export interface Rig {
  store: DetectionStateStore;
  resolve: jest.Mock<Promise<ResolveResult>, [{ signal?: AbortSignal }]>;
  detect: jest.Mock<Promise<DetectorEnd>, [DetectorRun]>;
  available: jest.Mock<Promise<boolean>, []>;
  channel: jest.Mock<Promise<Channel | undefined>, [string]>;
  toResolveRequest: jest.Mock;
  cart: { track: jest.Mock; drop: jest.Mock };
  epoch: { value: number };
  onAirBrands: Set<string>;
  directory: { channelsSettled: boolean };
  job: DetectionJob;
}

export function rig(channel: Channel = tiktok): Rig {
  const store = new DetectionStateStore();
  const resolve = jest.fn<Promise<ResolveResult>, [{ signal?: AbortSignal }]>();
  const detect = jest.fn<Promise<DetectorEnd>, [DetectorRun]>();
  const available = jest.fn<Promise<boolean>, []>().mockResolvedValue(true);
  const channelOf = jest.fn<Promise<Channel | undefined>, [string]>().mockResolvedValue(channel);
  const toResolveRequest = jest.fn(async (c: Channel) => ({ key: c.key, platform: c.platform }));
  const cart = { track: jest.fn(), drop: jest.fn() };
  const epoch = { value: 1 };
  const onAirBrands = new Set<string>();
  const directory = { channel: channelOf, toResolveRequest, channelsSettled: true };
  const detector: FrameDetector = { kind: Detector.FFMPEG, available, run: detect };
  const ctx = {
    store,
    directory,
    resolver: { resolve },
    settings: { get: () => Promise.resolve({ detector: Detector.FFMPEG }) },
    detectors: [detector],
    cart,
    loginEpoch: () => epoch.value,
    isOnAir: (brandId: string) => onAirBrands.has(brandId),
    framePathOf: () => FRAME_PATH,
  } as unknown as JobContext;
  const job = new DetectionJob(channel, ctx);
  store.update(channel.key, { jobState: JobState.RETRYING, status: LiveStatus.CHECKING });
  return {
    store,
    resolve,
    detect,
    available,
    channel: channelOf,
    toResolveRequest,
    cart,
    epoch,
    onAirBrands,
    directory,
    job,
  };
}

export const advance = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms);
