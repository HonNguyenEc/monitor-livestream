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
const ALLOWED_ORIGINS_KEY = 'ALLOWED_ORIGINS';
const BACKEND_URL_KEY = 'AUTO_LIVES_BACKEND_URL';
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const fail = (reason) => {
  throw new Error(`Environment "${ENVIRONMENT}": ${reason} (see ${ENVIRONMENTS_FILE})`);
};
const parseUrl = (text) => {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
};

const raw = environments[ENVIRONMENT];
if (typeof raw?.[ALLOWED_ORIGINS_KEY] !== 'string' || typeof raw?.[BACKEND_URL_KEY] !== 'string') {
  fail(`no values yet: fill ${ALLOWED_ORIGINS_KEY} and ${BACKEND_URL_KEY} as strings`);
}
const origins = raw[ALLOWED_ORIGINS_KEY].split(',').map((origin) => origin.trim());
for (const origin of origins) {
  const url = parseUrl(origin);
  if (!url || !/^https?:$/.test(url.protocol) || url.origin !== origin) {
    fail(
      `${ALLOWED_ORIGINS_KEY} entry "${origin}" is not an http(s) origin (scheme://host[:port])`,
    );
  }
}
const backend = parseUrl(raw[BACKEND_URL_KEY]);
if (
  !backend ||
  !(
    backend.protocol === 'https:' ||
    (backend.protocol === 'http:' && LOOPBACK_HOSTS.includes(backend.hostname))
  )
) {
  fail(`${BACKEND_URL_KEY} must be https, or http to a loopback host`);
}
const values = {
  [ALLOWED_ORIGINS_KEY]: raw[ALLOWED_ORIGINS_KEY],
  [BACKEND_URL_KEY]: raw[BACKEND_URL_KEY],
};

export function writeEnvironmentFile(dir) {
  writeFileSync(join(dir, ENVIRONMENT_FILE), `${JSON.stringify(values, null, 2)}\n`);
}
