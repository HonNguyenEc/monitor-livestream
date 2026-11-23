import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { BackendRequestError } from '../src/modules/backend/errors/backend-request.error';
import { DetectionJobManager } from '../src/modules/detection/services/detection-job.manager';
import { channelsFile, tiktokRow } from './helpers/channel-rows';
import { createTestApp } from './helpers/create-test-app';
import { createDataDir, removeDataDir } from './helpers/data-dir';
import {
  ADMIN_ACCESS,
  ADMIN_SESSION,
  fakeBackend,
  loginToFakeBackend,
} from './helpers/fake-backend';
import { hang } from './helpers/frame-grabs';
import { callApi } from './helpers/http';
import { pollUntil } from './helpers/poll-until';

const SHOP = 'tiktok_sample_shop';
const STREAM_RUN = {
  exitCode: 0,
  stdout: 'https://cdn.example/live.flv\n',
  stderr: '',
  timedOut: false,
};
const WAIT_LIMIT_MS = 5_000;
const OTHER_SESSION = { access_token: 'access-8', refresh_token: 'refresh-8' };

describe('Jobs follow the channel list (e2e)', () => {
  let app: NestFastifyApplication;
  let dataDir: string;
  let backend: ReturnType<typeof fakeBackend>;

  beforeEach(async () => {
    dataDir = await createDataDir({
      'mpv_layout.json': { detector: 'ffmpeg' },
      'channels.json': channelsFile([tiktokRow('sample_shop')]),
    });
    backend = fakeBackend({ brands: [], channels: { items: [tiktokRow('sample_shop')] } });
    app = await createTestApp({
      dataDir,
      backendHttp: backend,
      ytdlpRunner: { run: () => Promise.resolve(STREAM_RUN) },
      frameGrabber: { grab: hang },
    });
  });
  afterEach(async () => {
    await app.close();
    await removeDataDir(dataDir);
  });

  // The 30 s sweep timer would take too long to wait for; the sweep is what each tick runs.
  const sweep = (): Promise<void> =>
    (app.get(DetectionJobManager) as unknown as { sweep(): Promise<void> }).sweep();
  const jobState = async (): Promise<string> =>
    (await callApi(app, 'GET', `/shops/${SHOP}`)).json().job_state;
  const running = async (): Promise<void> => {
    await callApi(app, 'POST', `/shops/${SHOP}/detection/start`);
    await pollUntil(jobState, (state) => state !== 'stopped', WAIT_LIMIT_MS);
  };

  it('ends the job of a channel that a successful sync no longer lists', async () => {
    await loginToFakeBackend(app);
    await running();
    backend.data.channels = { items: [] };
    await callApi(app, 'POST', '/backend/sync');

    await sweep();

    expect(app.get(DetectionJobManager).isActive(SHOP)).toBe(false);
    expect((await callApi(app, 'GET', '/shops')).json().items).toEqual([]);
  });

  it("keeps the job running when another account's push leaves the list empty because its first sync failed", async () => {
    await loginToFakeBackend(app);
    await running();
    backend.data.access = { ...ADMIN_ACCESS, user_id: 8, role: 'shop' };
    backend.data.failures['/live-qc/channels'] = new BackendRequestError('x', 404, 'missing');

    const status = (await callApi(app, 'PUT', '/backend/session', OTHER_SESSION)).json();
    await sweep();

    expect(status.error).not.toBeNull();
    expect((await callApi(app, 'GET', '/shops')).json().items).toEqual([]);
    expect(app.get(DetectionJobManager).isActive(SHOP)).toBe(true);
  });

  it('keeps the brands and the board when only the channel read fails, and the cached channels', async () => {
    backend.data.brands = [{ id: 'b1', name: 'Brand', is_connect_shopee: true }];
    backend.data.failures['/live-qc/channels'] = new BackendRequestError('x', 404, 'missing');

    const login = (await callApi(app, 'PUT', '/backend/session', ADMIN_SESSION)).json();

    expect(login).toMatchObject({ connected: true, brands: 1, error: expect.any(String) });
    const { items } = (await callApi(app, 'GET', '/shops')).json();
    expect(items.map((row: { key: string }) => row.key)).toEqual([SHOP, expect.any(String)]);
  });
});
