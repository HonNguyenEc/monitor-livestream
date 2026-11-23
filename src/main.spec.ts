import { WORKER_ENV_VAR } from './common/process/process.constants';

describe('main', () => {
  afterEach(() => {
    jest.resetModules();
    delete process.env[WORKER_ENV_VAR];
  });

  const settle = (): Promise<void> => new Promise((done) => setImmediate(done));

  async function load(packaged: boolean): Promise<{
    runSupervisor: jest.Mock;
    runWorker: jest.Mock;
  }> {
    jest.resetModules();
    const runSupervisor = jest.fn();
    const runWorker = jest.fn().mockResolvedValue(undefined);
    jest.doMock('node:sea', () => ({ isSea: () => packaged }));
    jest.doMock('./common/process/run-supervisor', () => ({ runSupervisor }));
    jest.doMock('./worker', () => ({ runWorker }));
    jest.doMock('./app.module', () => {
      throw new Error('app.module must not load in the supervisor');
    });
    await import('./main');
    await settle();
    return { runSupervisor, runWorker };
  }

  it('runs only the supervisor for a packaged exe without the worker marker', async () => {
    const { runSupervisor, runWorker } = await load(true);
    expect(runSupervisor).toHaveBeenCalled();
    expect(runWorker).not.toHaveBeenCalled();
  });

  it('runs the worker when packaged with the marker, and unpackaged', async () => {
    process.env[WORKER_ENV_VAR] = '1';
    const packaged = await load(true);
    expect(packaged.runWorker).toHaveBeenCalledWith(true);
    expect(packaged.runSupervisor).not.toHaveBeenCalled();
    delete process.env[WORKER_ENV_VAR];
    const source = await load(false);
    expect(source.runWorker).toHaveBeenCalledWith(false);
  });
});
