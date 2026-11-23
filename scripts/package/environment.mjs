import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENV_ARG_PREFIX = '--env=';
const ENVIRONMENTS_FILE = join(dirname(fileURLToPath(import.meta.url)), 'environments.json');
export const ENVIRONMENT_FILE = 'environment.json';

const environments = JSON.parse(readFileSync(ENVIRONMENTS_FILE, 'utf8'));
const names = Object.keys(environments);
const usage = `Usage: npm run package -- --env=<${names.join('|')}>`;

const requested = process.argv.find((arg) => arg.startsWith(ENV_ARG_PREFIX));
export const ENVIRONMENT = requested?.slice(ENV_ARG_PREFIX.length);
if (!ENVIRONMENT || !names.includes(ENVIRONMENT)) {
  throw new Error(`Missing or unknown environment. ${usage}`);
}
const values = environments[ENVIRONMENT];
if (!values?.ALLOWED_ORIGINS || !values?.AUTO_LIVES_BACKEND_URL) {
  throw new Error(
    `Environment "${ENVIRONMENT}" has no values yet: fill ALLOWED_ORIGINS and ` +
      `AUTO_LIVES_BACKEND_URL in ${ENVIRONMENTS_FILE}`,
  );
}

export function writeEnvironmentFile(dir) {
  writeFileSync(join(dir, ENVIRONMENT_FILE), `${JSON.stringify(values, null, 2)}\n`);
}
