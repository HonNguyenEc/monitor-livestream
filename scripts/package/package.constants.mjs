import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const { version: VERSION } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const BUILD_DIR = join(ROOT, 'build');
export const SEA_WORK_DIR = join(BUILD_DIR, 'sea');
export const DOWNLOAD_DIR = join(BUILD_DIR, 'downloads');
export const EXE_DIR = join(BUILD_DIR, 'exe');
export const EXE_NAME = 'live-qc-service.exe';
export const INSTALLER_DIR = join(BUILD_DIR, 'installer');
export const INSTALLER_BASENAME = 'LiveQC-Setup';
export const MANIFEST_FILE = 'latest.json';
export const LICENSES_FOLDER = 'licenses';

// Shared with the service; read from its build, so every package script runs after `nest build`.
const require = createRequire(import.meta.url);
const distConstants = (...path) => require(join(ROOT, 'dist', ...path));
export const { SWAGGER_UI_FOLDER } = distConstants('openapi', 'openapi.constants.js');
export const { APP_DATA_FOLDER, DATA_FOLDER } = distConstants(
  'common',
  'constants',
  'app.constants.js',
);
export const { TOOLS_FOLDER } = distConstants('common', 'process', 'process.constants.js');
export const { BUNDLED_MPV_FOLDER } = distConstants(
  'modules',
  'players',
  'constants',
  'players.constants.js',
);
