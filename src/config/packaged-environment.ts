import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isSea } from 'node:sea';
import { Logger } from '@nestjs/common';

import { ENVIRONMENT_FILE } from '../common/constants/app.constants';

const LOG_CONTEXT = 'PackagedEnvironment';
const PACKAGED_ENV_NAMES = ['ALLOWED_ORIGINS', 'AUTO_LIVES_BACKEND_URL'];

export interface PackagedEnvironmentResult {
  path: string;
  applied: string[];
  /** Set when the file exists but cannot be used; a missing file is not an error. */
  error?: string;
}

// Fills only unset or blank variables, so the shell and the data folder .env keep priority.
export function applyPackagedEnvironment(
  dir: string,
  env: NodeJS.ProcessEnv = process.env,
): PackagedEnvironmentResult {
  const path = join(dir, ENVIRONMENT_FILE);
  const result: PackagedEnvironmentResult = { path, applied: [] };
  let values: unknown;
  try {
    values = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      result.error = (error as Error).message;
    }
    return result;
  }
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    result.error = 'expected a JSON object';
    return result;
  }
  for (const name of PACKAGED_ENV_NAMES) {
    const value = Object.hasOwn(values, name)
      ? (values as Record<string, unknown>)[name]
      : undefined;
    const current = env[name];
    if (typeof value === 'string' && (typeof current !== 'string' || !current.trim())) {
      env[name] = value;
      result.applied.push(name);
    }
  }
  return result;
}

let startupResult: PackagedEnvironmentResult | undefined;

export function applyPackagedEnvironmentWhenInstalled(): void {
  if (isSea()) {
    startupResult = applyPackagedEnvironment(dirname(process.execPath));
  }
}

// Called after the log redirect, which happens later than module load. A broken file only logs an
// error: the service still starts, on the built-in defaults, so the operator can read the log.
export function logPackagedEnvironment(): void {
  if (!startupResult) {
    return;
  }
  const logger = new Logger(LOG_CONTEXT);
  if (startupResult.error) {
    logger.error(
      `${startupResult.path} is unusable (${startupResult.error}); built-in defaults apply. Reinstall the service.`,
    );
  } else {
    logger.log(`${ENVIRONMENT_FILE} supplied: ${startupResult.applied.join(', ') || 'nothing'}`);
  }
}
