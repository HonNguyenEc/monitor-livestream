import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { AppModule } from '../../src/app.module';
import { configureApp, createFastifyAdapter } from '../../src/app.setup';
import { DATA_DIR } from '../../src/config/data-dir.module';
import { ACCESS_TOKEN } from '../../src/modules/auth';
import { BackendHttpClient } from '../../src/modules/backend/clients/backend-http.client';
import { backendConfig, toBackendConfig } from '../../src/modules/backend/config/backend.config';
import { DEFAULT_BACKEND_URL } from '../../src/modules/backend/constants/backend.constants';
import { ClusterWindowService } from '../../src/modules/cluster-window/services/cluster-window.service';
import { FfmpegFrameGrabber } from '../../src/modules/detection/detectors/ffmpeg-frame-grabber';
import { FALLBACK_WORK_AREA } from '../../src/modules/layout/constants/layout.constants';
import { ScreenAreaDto } from '../../src/modules/layout/dtos/screen-area.dto';
import { WorkAreaProvider } from '../../src/modules/layout/services/work-area.provider';
import { MPV_IPC_CLIENT_FACTORY } from '../../src/modules/players/services/mpv-ipc-client.factory';
import { MpvPlayerProvider } from '../../src/modules/players/services/mpv-player.provider';
import { PlayerLocator } from '../../src/modules/players/services/player-locator.service';
import { ChildProcessRegistry } from '../../src/modules/processes/services/child-process-registry.service';
import { TikTokRoomClient } from '../../src/modules/resolvers/tiktok/tiktok-room.client';
import { YTDLP_RUNNER } from '../../src/modules/resolvers/ytdlp/ytdlp-runner';
import { SellerCenterClient } from '../../src/modules/shopee/clients/seller-center.client';
import { missingDataDir } from './data-dir';
import { TEST_ACCESS_TOKEN } from './http';
import {
  fakeChildProcessRegistry,
  fakeClusterWindow,
  fakeFrameGrabber,
  fakeMpvIpcFactory,
  fakeMpvPlayerProvider,
  fakePlayerLocator,
  fakeSellerCenterClient,
  fakeTikTokRoomClient,
  fakeYtDlpRunner,
  rejectNetwork,
} from './outbound-fakes';

export interface TestAppOptions {
  /** Defaults to a temp folder that does not exist yet, so a test that passes none starts without channels and any write lands in the temp folder, never the repo. */
  dataDir?: string;
  /** Replaces calls to Shopee (the cookie check of a shop, the Seller Center lookups of a resolve); calls it does not list fail. */
  sellerCenter?: Partial<Record<keyof SellerCenterClient, unknown>>;
  /** Replaces the livestream-backend calls, so tests never reach a real backend. */
  backendHttp?: Pick<BackendHttpClient, 'request'>;
  /** AUTO_LIVES_BACKEND_URL for the app; defaults to DEFAULT_BACKEND_URL whatever the developer's .env says. */
  backendUrl?: string;
  /** Replaces the TikTok room API; by default a call fails. */
  tiktokRoom?: Pick<TikTokRoomClient, 'fetchRoom'>;
  /** Replaces yt-dlp; by default a run fails. */
  ytdlpRunner?: { run: (...args: never[]) => Promise<unknown> };
  /** Replaces the player lookup; by default a call fails. */
  playerLocator?: Pick<PlayerLocator, 'find'>;
  /** Replaces the located mpv player; by default the lookup finds none. */
  mpvPlayer?: Pick<MpvPlayerProvider, 'get' | 'forget'>;
  /** Replaces the IPC client of a launched mpv; by default building one fails. */
  mpvIpc?: (pipePath: string) => unknown;
  /** Replaces the FFmpeg frame grab; by default a grab fails. */
  frameGrabber?: Pick<FfmpegFrameGrabber, 'grab'> & Partial<Pick<FfmpegFrameGrabber, 'available'>>;
  /** Replaces the child process registry; by default a launch fails and nothing is swept. */
  childProcesses?: Partial<Record<keyof ChildProcessRegistry, unknown>>;
  /** The screen work area; defaults to the fallback, whatever the developer's screen is. */
  workArea?: ScreenAreaDto;
}

export async function createTestApp(options: TestAppOptions = {}): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DATA_DIR)
    .useValue(options.dataDir ?? missingDataDir())
    .overrideProvider(ACCESS_TOKEN)
    .useValue(TEST_ACCESS_TOKEN)
    .overrideProvider(SellerCenterClient)
    .useValue({ ...fakeSellerCenterClient, ...options.sellerCenter })
    .overrideProvider(BackendHttpClient)
    .useValue(options.backendHttp ?? { request: rejectNetwork })
    .overrideProvider(TikTokRoomClient)
    .useValue(options.tiktokRoom ?? fakeTikTokRoomClient)
    .overrideProvider(YTDLP_RUNNER)
    .useValue(options.ytdlpRunner ?? fakeYtDlpRunner)
    .overrideProvider(PlayerLocator)
    .useValue(options.playerLocator ?? fakePlayerLocator)
    .overrideProvider(MpvPlayerProvider)
    .useValue(options.mpvPlayer ?? fakeMpvPlayerProvider)
    .overrideProvider(MPV_IPC_CLIENT_FACTORY)
    .useValue(options.mpvIpc ?? fakeMpvIpcFactory)
    .overrideProvider(FfmpegFrameGrabber)
    .useValue({ ...fakeFrameGrabber, ...options.frameGrabber })
    .overrideProvider(ChildProcessRegistry)
    .useValue(options.childProcesses ?? fakeChildProcessRegistry)
    .overrideProvider(ClusterWindowService)
    .useValue(fakeClusterWindow)
    .overrideProvider(WorkAreaProvider)
    .useValue({ get: () => options.workArea ?? FALLBACK_WORK_AREA })
    .overrideProvider(backendConfig.KEY)
    .useValue(toBackendConfig(options.backendUrl ?? DEFAULT_BACKEND_URL))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
  configureApp(app);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
