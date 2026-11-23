import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';

import { createDataDir, removeDataDir } from '../../../../test/helpers/data-dir';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { CHANNELS_FILE } from '../constants/backend.constants';
import { ChannelCache } from '../models/backend-channel.model';
import { ChannelCacheRepository } from './channel-cache.repository';

const CACHE: ChannelCache = {
  user_id: 7,
  items: [
    {
      source: ShopSource.MANUAL,
      id: 'c-1',
      platform: Platform.TIKTOK,
      name: 'Uni',
      username: 'unidry',
      shopee_user_id: null,
      shopee_shop_id: null,
      brand_id: null,
      is_active: true,
    },
  ],
};

describe('ChannelCacheRepository', () => {
  let dir: string;
  let repo: ChannelCacheRepository;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    dir = await createDataDir({});
    repo = new ChannelCacheRepository(dir);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await removeDataDir(dir);
  });

  const path = (): string => join(dir, CHANNELS_FILE);

  it('loads nothing, quietly, when there is no file', async () => {
    expect(await repo.load()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('round-trips the list with its owner', async () => {
    await repo.save(CACHE);

    expect(await repo.load()).toEqual(CACHE);
  });

  it('replaces the file whole through a temp file, leaving none behind', async () => {
    await repo.save(CACHE);
    await repo.save({ user_id: 8, items: [] });

    expect(JSON.parse(await readFile(path(), 'utf8'))).toEqual({ user_id: 8, items: [] });
    expect(await readdir(dir)).toEqual([CHANNELS_FILE]);
  });

  it.each([
    ['not JSON', '{oops'],
    ['not an object', '[]'],
    ['without an owner', '{"items":[]}'],
    ['with items that are not a list', '{"user_id":7,"items":"x"}'],
  ])(
    'reads a file that is %s as empty and warns once, leaving it as it is',
    async (_case, text) => {
      await writeFile(path(), text, 'utf8');

      expect(await repo.load()).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(await readFile(path(), 'utf8')).toBe(text);
    },
  );

  it('skips a stored row the service cannot monitor', async () => {
    await writeFile(
      path(),
      JSON.stringify({
        user_id: 7,
        items: [{ source: 'manual', platform: 'tiktok', username: '' }, ...CACHE.items],
      }),
      'utf8',
    );

    expect(await repo.load()).toEqual(CACHE);
  });

  it('only logs a failed write, keeping the service on its memory copy', async () => {
    await writeFile(join(dir, 'blocker'), 'a file where a folder should be', 'utf8');
    const blocked = new ChannelCacheRepository(join(dir, 'blocker'));

    await expect(blocked.save(CACHE)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
