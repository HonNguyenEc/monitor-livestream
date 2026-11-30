import { runHidden } from '../../../common/process/hidden-process';
import { POWERSHELL_EXE } from '../../../common/process/process.constants';
import { WORK_AREA_QUERY_ARGS, WORK_AREA_QUERY_TIMEOUT_MS } from '../constants/layout.constants';
import { parseWorkArea } from './work-area';

// Runs the real script: a quoting slip in WORK_AREA_QUERY_ARGS shows only when PowerShell parses it.
const itOnWindows = process.platform === 'win32' ? it : it.skip;

describe('the work area query', () => {
  itOnWindows(
    'prints an area parseWorkArea reads',
    async () => {
      const run = await runHidden(POWERSHELL_EXE, WORK_AREA_QUERY_ARGS, {
        timeoutMs: WORK_AREA_QUERY_TIMEOUT_MS,
      });
      expect(run).toMatchObject({ exitCode: 0, timedOut: false });
      expect(parseWorkArea(run.stdout)).not.toBeNull();
    },
    WORK_AREA_QUERY_TIMEOUT_MS,
  );
});
