import { RunResult, runHidden } from '../../../common/process/hidden-process';
import { FALLBACK_WORK_AREA } from '../constants/layout.constants';
import { WorkAreaProvider } from './work-area.provider';

jest.mock('../../../common/process/hidden-process');
const run = jest.mocked(runHidden);

const answer = (stdout: string, exitCode = 0): RunResult => ({
  exitCode,
  stdout,
  stderr: '',
  timedOut: false,
});

// The query runs on Windows only.
const itOnWindows = process.platform === 'win32' ? it : it.skip;

describe('WorkAreaProvider', () => {
  const loaded = async (): Promise<WorkAreaProvider> => {
    const provider = new WorkAreaProvider();
    provider.onApplicationBootstrap();
    await new Promise(setImmediate);
    return provider;
  };

  itOnWindows('answers the fallback before the query ends', () => {
    run.mockReturnValue(new Promise(() => undefined));
    const provider = new WorkAreaProvider();
    provider.onApplicationBootstrap();
    expect(provider.get()).toEqual(FALLBACK_WORK_AREA);
  });

  itOnWindows('answers the work area the query printed', async () => {
    run.mockResolvedValue(answer('{"x":0,"y":0,"width":2560,"height":1392}'));
    expect((await loaded()).get()).toEqual({ x: 0, y: 0, width: 2560, height: 1392 });
  });

  itOnWindows('keeps the fallback when the query fails or prints nonsense', async () => {
    run.mockResolvedValue(answer('{"x":0,"y":0,"width":2560,"height":1392}', 1));
    expect((await loaded()).get()).toEqual(FALLBACK_WORK_AREA);
    run.mockResolvedValue(answer('oops'));
    expect((await loaded()).get()).toEqual(FALLBACK_WORK_AREA);
  });
});
