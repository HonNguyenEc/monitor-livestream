import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { copyFile, cp } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { DOWNLOAD_DIR, EXE_DIR, LICENSES_FOLDER, ROOT } from './package.constants.mjs';

const require = createRequire(import.meta.url);
const { TOOLS_FOLDER } = require(join(ROOT, 'dist', 'common', 'process', 'process.constants.js'));
const { BUNDLED_MPV_FOLDER } = require(
  join(ROOT, 'dist', 'modules', 'players', 'constants', 'players.constants.js'),
);

const NOTICES_FILE = 'THIRD-PARTY-NOTICES.txt';
const FFMPEG_ROOT = 'ffmpeg-n8.1.3-35-gf1acb0a266-win64-lgpl-8.1';
// Windows' own tar (bsdtar) reads zip; the Git Bash tar on PATH does not.
const TAR_EXE = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

// Change a version by changing its url and sha256 together, then update THIRD-PARTY-NOTICES.txt.
const DOWNLOADS = {
  mpv: {
    file: 'mpv-v0.42.0-x86_64-pc-windows-msvc.zip',
    url: 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-pc-windows-msvc.zip',
    sha256: '8dd69cbab079086765fa5d873c09513b2834b85d146c1301718a757e8c0595ef',
  },
  // shortcut: BtbN prunes old autobuilds; when this URL is gone, pin a newer n8.1 LGPL build from its releases page.
  ffmpeg: {
    file: `${FFMPEG_ROOT}.zip`,
    url: `https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-17-12-40/${FFMPEG_ROOT}.zip`,
    sha256: '18391ca66565f110267357a7a290d72dbca2032859764a13e1de3b1938055965',
  },
  mpvLicense: {
    file: 'mpv-LICENSE.GPL',
    url: 'https://raw.githubusercontent.com/mpv-player/mpv/v0.42.0/LICENSE.GPL',
    sha256: 'edaef632cbb643e4e7a221717a6c441a4c1a7c918e6e4d56debc3d8739b233f6',
  },
  mpvCopyright: {
    file: 'mpv-Copyright',
    url: 'https://raw.githubusercontent.com/mpv-player/mpv/v0.42.0/Copyright',
    sha256: 'bfe9ee4cceabcb8ecbfadf208d04156f73d801e6a57369a5606bb8341e204a23',
  },
  // The FFmpeg build is LGPLv3, which is GPLv3 plus extra permissions, so both texts ship.
  ffmpegGpl: {
    file: 'ffmpeg-COPYING.GPLv3',
    url: 'https://raw.githubusercontent.com/FFmpeg/FFmpeg/n8.1.3/COPYING.GPLv3',
    sha256: '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903',
  },
  // vulkan-1.dll beside mpv.exe is the Khronos Vulkan loader.
  apacheLicense: {
    file: 'apache-LICENSE-2.0.txt',
    url: 'https://www.apache.org/licenses/LICENSE-2.0.txt',
    sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  },
};

const sha256Of = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The pinned file, from the download cache when its hash still matches. */
async function fetchPinned({ file, url, sha256 }) {
  const path = join(DOWNLOAD_DIR, file);
  if (existsSync(path) && sha256Of(path) === sha256) return path;
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok || !response.body) {
    throw new Error(`Download of ${url} failed: HTTP ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
  const actual = sha256Of(path);
  if (actual !== sha256) {
    rmSync(path);
    throw new Error(`${file} has sha256 ${actual}, expected ${sha256}; refusing to ship it`);
  }
  return path;
}

function extract(archive, destination, entries) {
  mkdirSync(destination, { recursive: true });
  execFileSync(TAR_EXE, ['-xf', archive, '-C', destination, ...entries], { stdio: 'inherit' });
}

if (!existsSync(EXE_DIR)) {
  throw new Error(`${EXE_DIR} is missing; run build-exe.mjs first`);
}
mkdirSync(DOWNLOAD_DIR, { recursive: true });
const archives = {};
for (const [name, pin] of Object.entries(DOWNLOADS)) archives[name] = await fetchPinned(pin);

const mpvDir = join(EXE_DIR, BUNDLED_MPV_FOLDER);
const toolsDir = join(EXE_DIR, TOOLS_FOLDER);
const licensesDir = join(EXE_DIR, LICENSES_FOLDER);
const unpackDir = join(DOWNLOAD_DIR, 'unpacked');
rmSync(unpackDir, { recursive: true, force: true });
// mpv.com and the register scripts are for a console install, not for a player the service launches.
extract(archives.mpv, mpvDir, ['mpv.exe', 'vulkan-1.dll']);
extract(archives.ffmpeg, unpackDir, [
  `${FFMPEG_ROOT}/bin/ffmpeg.exe`,
  `${FFMPEG_ROOT}/LICENSE.txt`,
]);
mkdirSync(toolsDir, { recursive: true });
mkdirSync(licensesDir, { recursive: true });
await copyFile(join(unpackDir, FFMPEG_ROOT, 'bin', 'ffmpeg.exe'), join(toolsDir, 'ffmpeg.exe'));
await copyFile(
  join(unpackDir, FFMPEG_ROOT, 'LICENSE.txt'),
  join(licensesDir, 'ffmpeg-LICENSE.txt'),
);
await copyFile(archives.mpvLicense, join(licensesDir, 'mpv-LICENSE.GPL.txt'));
await copyFile(archives.mpvCopyright, join(licensesDir, 'mpv-Copyright.txt'));
await copyFile(archives.ffmpegGpl, join(licensesDir, 'ffmpeg-COPYING.GPLv3.txt'));
await copyFile(archives.apacheLicense, join(licensesDir, 'vulkan-loader-LICENSE-2.0.txt'));
await cp(join(ROOT, 'scripts', 'package', NOTICES_FILE), join(licensesDir, NOTICES_FILE));
rmSync(unpackDir, { recursive: true, force: true });

console.log(`Staged mpv, FFmpeg and their licenses into ${EXE_DIR}`);
