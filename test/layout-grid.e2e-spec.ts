import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from './helpers/create-test-app';
import { createDataDir, removeDataDir } from './helpers/data-dir';
import { hang } from './helpers/frame-grabs';
import { callApi } from './helpers/http';
import { pollUntil } from './helpers/poll-until';

const SHOPS = ['tiktok_first_shop', 'tiktok_second_shop'];
const STREAM_RUN = {
  exitCode: 0,
  stdout: 'https://cdn.example/live.flv\n',
  stderr: '',
  timedOut: false,
};
const WORK_AREA = { x: 0, y: 0, width: 2560, height: 1392 };
const WAIT_LIMIT_MS = 5_000;

describe('Monitor Livestream grid layout (e2e)', () => {
  let app: NestFastifyApplication;
  let dataDir: string;

  afterEach(async () => {
    for (const key of SHOPS) await callApi(app, 'POST', `/shops/${key}/detection/stop`);
    await app.close();
    await removeDataDir(dataDir);
  });

  async function startJobs(layout: Record<string, unknown>): Promise<void> {
    dataDir = await createDataDir({
      'mpv_layout.json': { detector: 'ffmpeg', ...layout },
      'shops.json': {
        shops: [
          { platform: 'tiktok', username: 'first_shop' },
          { platform: 'tiktok', username: 'second_shop' },
        ],
      },
    });
    app = await createTestApp({
      dataDir,
      workArea: WORK_AREA,
      ytdlpRunner: { run: () => Promise.resolve(STREAM_RUN) },
      frameGrabber: { grab: hang },
    });
    for (const key of SHOPS) await callApi(app, 'POST', `/shops/${key}/detection/start`);
    await pollUntil(
      async () => (await callApi(app, 'GET', '/settings/layout')).json().tiles.length,
      (count) => count === SHOPS.length,
      WAIT_LIMIT_MS,
    );
  }

  it('hides the tiles past a fixed grid and reports the screen work area', async () => {
    await startJobs({ rows: 1, columns: 1 });

    const snapshot = (await callApi(app, 'GET', '/settings/layout')).json();
    const wall = (await callApi(app, 'GET', '/wall')).json();

    expect(snapshot).toMatchObject({ screen: WORK_AREA, area: WORK_AREA, rows: 1, columns: 1 });
    expect(snapshot.tiles.map((tile: { visible: boolean }) => tile.visible)).toEqual([true, false]);
    expect(wall.tiles.map((tile: { visible: boolean }) => tile.visible)).toEqual([true, false]);
  });

  it('sizes an auto grid in the saved window area', async () => {
    const window = { x: 10, y: 20, width: 400, height: 900 };
    await startJobs(window);

    const snapshot = (await callApi(app, 'GET', '/settings/layout')).json();

    // 2 portrait tiles, gap 4, in 400x900: one column shows min(396, (892 / 2 - 22) * 9 / 16) = 238.5 px wide, two show 196.
    expect(snapshot).toMatchObject({ screen: WORK_AREA, area: window, rows: 2, columns: 1 });
    expect(snapshot.tiles.every((tile: { visible: boolean }) => tile.visible)).toBe(true);
  });
});
