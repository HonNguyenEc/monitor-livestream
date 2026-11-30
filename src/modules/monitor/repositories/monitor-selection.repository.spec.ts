import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Platform } from '../../../common/enums/platform.enum';
import { createDataDir, removeDataDir } from '../../../../test/helpers/data-dir';
import { MONITOR_FILE } from '../constants/monitor.constants';
import { MonitorSelectionRepository } from './monitor-selection.repository';

describe('MonitorSelectionRepository', () => {
  let dir: string;
  let repo: MonitorSelectionRepository;

  beforeEach(async () => {
    dir = await createDataDir({});
    repo = new MonitorSelectionRepository(dir);
  });
  afterEach(() => removeDataDir(dir));

  const path = (): string => join(dir, MONITOR_FILE);

  it('loads nothing when there is no file', async () => {
    expect(await repo.load()).toBeNull();
  });

  it('round-trips a keyed selection and one of every channel, and removes the file for null', async () => {
    const keyed = { platforms: [Platform.TIKTOK], keys: new Set(['tiktok_a']) };
    await repo.store(keyed);
    expect(await repo.load()).toEqual(keyed);

    const all = { platforms: [Platform.SHOPEE, Platform.TIKTOK], keys: null };
    await repo.store(all);
    expect(await repo.load()).toEqual(all);

    await repo.store(null);
    await expect(stat(path())).rejects.toThrow();
  });

  it.each([
    ['not JSON', '{oops'],
    ['not an object', '[]'],
    ['no platform', '{"platforms":[],"keys":null}'],
    ['only unknown platforms', '{"platforms":["x"],"keys":null}'],
    ['keys that are not a list', '{"platforms":["tiktok"],"keys":"a"}'],
    ['keys missing', '{"platforms":["tiktok"]}'],
  ])('loads nothing from a file that is %s, and leaves it as it is', async (_case, text) => {
    await writeFile(path(), text, 'utf8');

    expect(await repo.load()).toBeNull();
    expect(await readFile(path(), 'utf8')).toBe(text);
  });

  it('ignores unknown platforms, empty, duplicate and non-string keys, and keeps the rest', async () => {
    await writeFile(path(), '{"platforms":["tiktok","x","tiktok"],"keys":["a","a","",1]}', 'utf8');

    expect(await repo.load()).toEqual({ platforms: [Platform.TIKTOK], keys: new Set(['a']) });
  });
});
