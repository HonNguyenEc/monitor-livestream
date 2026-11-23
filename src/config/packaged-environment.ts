import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isSea } from 'node:sea';
import { Logger } from '@nestjs/common';

import { ENVIRONMENT_FILE } from '../common/constants/app.constants';

const logger = new Logger('PackagedEnvironment');

// Fills only unset or blank variables, so the shell and the data folder .env keep priority.
export function applyPackagedEnvironment(dir: string, env: NodeJS.ProcessEnv = process.env): void {
  const path = join(dir, ENVIRONMENT_FILE);
  let values: Record<string, unknown>;
  try {
    values = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(`Cannot read ${path} (${(error as Error).message}); ignoring it`);
    }
    return;
  }
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === 'string' && !env[name]?.trim()) {
      env[name] = value;
    }
  }
}

export function applyPackagedEnvironmentWhenInstalled(): void {
  if (isSea()) {
    applyPackagedEnvironment(dirname(process.execPath));
  }
}
