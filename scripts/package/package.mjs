import { execSync } from 'node:child_process';

// Imported first so a bad --env fails before the slow exe build.
import './environment.mjs';

execSync('npm run package:exe', { stdio: 'inherit' });
await import('./build-installer.mjs');
