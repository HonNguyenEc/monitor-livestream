import { EventEmitter } from 'node:events';

import { WORKER_ENV_VAR } from './common/process/process.constants';

const emitter: NodeJS.EventEmitter = process;
const LOADED_TOO_EARLY = ['./app.module', './config/packaged-environment', './worker'];

describe('main on the supervisor path', () => {
  const settle = (): Promise<void> => new Promise((done) => setImmediate(done));
  const EVENTS = ['uncaughtException', 'unhandledRejection'] as const;
  const strayHandlers = (): Map<string, unknown[]> =>
    new Map(EVENTS.map((event) => [event, emitter.listeners(event)]));

  afterEach(() => {
    jest.restoreAllMocks();
    jest.resetModules();
  });

  it('reaches the worker spawn through the real supervisor modules without loading Nest or the env config', async () => {
    delete process.env[WORKER_ENV_VAR];
    const before = strayHandlers();
    const spawnHidden = jest.fn(() => new EventEmitter());
    jest.resetModules();
    jest.doMock('node:sea', () => ({ isSea: () => true }));
    jest.doMock('./common/process/hidden-process', () => ({ spawnHidden }));
    jest.doMock('./common/logging/log-file', () => ({ redirectOutputToSharedLogFile: jest.fn() }));
    for (const path of LOADED_TOO_EARLY) {
      jest.doMock(path, () => {
        throw new Error(`${path} was loaded by the supervisor`);
      });
    }
    const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

    await import('./main');
    await settle();

    expect(spawnHidden).toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    const loaded = Object.keys(require.cache);
    expect(loaded.some((file) => /app\.module|packaged-environment/.test(file))).toBe(false);
    for (const event of EVENTS) {
      for (const listener of emitter.listeners(event)) {
        if (!before.get(event)?.includes(listener)) emitter.off(event, listener as () => void);
      }
    }
  });
});
