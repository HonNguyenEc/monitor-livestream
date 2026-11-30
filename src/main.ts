import { isSea } from 'node:sea';

import { BOOTSTRAP_FAILED_MESSAGE } from './common/constants/app.constants';
import { exitCodeFor } from './common/logging/exit-code';
import { logFatalAndExit } from './common/logging/fatal-errors';
import { WORKER_ENV_VALUE, WORKER_ENV_VAR } from './common/process/process.constants';
import { runSupervisor } from './common/process/run-supervisor';

async function bootstrap(): Promise<void> {
  const packaged = isSea();
  if (packaged && process.env[WORKER_ENV_VAR] !== WORKER_ENV_VALUE) {
    return runSupervisor();
  }
  const { runWorker } = await import('./worker');
  return runWorker(packaged);
}

bootstrap().catch((error: unknown) =>
  logFatalAndExit(BOOTSTRAP_FAILED_MESSAGE, error, exitCodeFor(error)),
);
