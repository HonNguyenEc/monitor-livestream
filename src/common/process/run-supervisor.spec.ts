import { EventEmitter } from 'node:events';

import { spawnHidden } from './hidden-process';
import { WORKER_ENV_VALUE, WORKER_ENV_VAR } from './process.constants';
import { runSupervisor } from './run-supervisor';

jest.mock('./hidden-process');
jest.mock('../logging/log-file');
jest.mock('../logging/fatal-errors');
jest.mock('../../config/runtime-paths', () => ({ resolveDataDir: () => 'data' }));

describe('runSupervisor', () => {
  it('spawns itself as a worker with the marker env, never as another supervisor', () => {
    jest.mocked(spawnHidden).mockReturnValue(new EventEmitter() as never);
    runSupervisor();
    expect(spawnHidden).toHaveBeenCalledWith(
      process.execPath,
      [],
      'ignore',
      expect.objectContaining({ [WORKER_ENV_VAR]: WORKER_ENV_VALUE }),
    );
  });
});
