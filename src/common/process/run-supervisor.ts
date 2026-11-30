import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { APP_DATA_FOLDER, LOG_FOLDER } from '../constants/app.constants';
import { resolveDataDir } from '../../config/runtime-paths';
import { logFatalErrors } from '../logging/fatal-errors';
import { redirectOutputToSharedLogFile } from '../logging/log-file';
import { spawnHidden } from './hidden-process';
import { WORKER_ENV_VALUE, WORKER_ENV_VAR } from './process.constants';
import { superviseWorker } from './supervisor';

/** The packaged exe's default mode: a bare process that only keeps a worker copy of itself alive. */
export function runSupervisor(): void {
  redirectOutputToSharedLogFile(
    join(resolveDataDir(), LOG_FOLDER),
    join(tmpdir(), APP_DATA_FOLDER, LOG_FOLDER),
  );
  logFatalErrors();
  superviseWorker(
    () =>
      spawnHidden(process.execPath, [], 'ignore', {
        ...process.env,
        [WORKER_ENV_VAR]: WORKER_ENV_VALUE,
      }),
    (code) => process.exit(code),
  );
}
