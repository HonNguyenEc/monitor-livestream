import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ENVIRONMENT_FILE } from '../common/constants/app.constants';
import { applyPackagedEnvironment } from './packaged-environment';

describe('applyPackagedEnvironment', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'env-config-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (content: string): void => writeFileSync(join(dir, ENVIRONMENT_FILE), content);

  it('fills unset and blank variables only, so shell and .env win', () => {
    write('{"ALLOWED_ORIGINS":"https://a.test","AUTO_LIVES_BACKEND_URL":"https://b.test","X":"y"}');
    const env: NodeJS.ProcessEnv = {
      ALLOWED_ORIGINS: '  ',
      AUTO_LIVES_BACKEND_URL: 'http://localhost:8000',
    };

    applyPackagedEnvironment(dir, env);

    expect(env).toEqual({
      ALLOWED_ORIGINS: 'https://a.test',
      AUTO_LIVES_BACKEND_URL: 'http://localhost:8000',
      X: 'y',
    });
  });

  it('ignores a missing file, malformed JSON and non-string values', () => {
    const env: NodeJS.ProcessEnv = {};
    applyPackagedEnvironment(dir, env);
    write('not json');
    applyPackagedEnvironment(dir, env);
    write('{"QC_PORT":8765}');
    applyPackagedEnvironment(dir, env);

    expect(env).toEqual({});
  });
});
