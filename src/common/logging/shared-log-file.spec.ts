import { mkdtempSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LOG_FILE, ROTATED_LOG_SUFFIX } from '../constants/app.constants';
import { redirectOutputToSharedLogFile } from './log-file';

describe('redirectOutputToSharedLogFile', () => {
  const realWrite = process.stdout.write;
  afterEach(() => {
    process.stdout.write = realWrite;
  });

  it('appends each line to whatever file is at the path now', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-qc-shared-'));
    redirectOutputToSharedLogFile(dir, dir);
    const path = join(dir, LOG_FILE);
    process.stdout.write('first\n');
    renameSync(path, `${path}${ROTATED_LOG_SUFFIX}`);
    process.stdout.write('second\n');
    expect(readFileSync(path, 'utf8')).toBe('second\n');
    expect(readFileSync(`${path}${ROTATED_LOG_SUFFIX}`, 'utf8')).toBe('first\n');
  });
});
