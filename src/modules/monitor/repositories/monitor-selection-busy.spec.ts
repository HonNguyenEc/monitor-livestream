import { Platform } from '../../../common/enums/platform.enum';
import { createDataDir, removeDataDir } from '../../../../test/helpers/data-dir';
import { MonitorSelectionRepository } from './monitor-selection.repository';

const mockRm = jest.fn();

jest.mock('node:fs/promises', () => {
  const actual = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
  return { ...actual, rm: (...args: unknown[]) => mockRm(...args) };
});

describe('MonitorSelectionRepository removal retry', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await createDataDir({});
    mockRm.mockReset();
  });
  afterEach(() => removeDataDir(dir));

  it('retries a busy file until it is removed', async () => {
    const real = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises').rm;
    mockRm
      .mockRejectedValueOnce(Object.assign(new Error('EBUSY'), { code: 'EBUSY' }))
      .mockImplementation(real);
    const repo = new MonitorSelectionRepository(dir);
    await repo.store({ platforms: [Platform.TIKTOK], keys: null });

    await repo.store(null);

    expect(mockRm).toHaveBeenCalledTimes(2);
    expect(await repo.load()).toBeNull();
  });
});
