import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    });
  });

  it('applies only the two allowlisted keys and reports them', () => {
    write('{"ALLOWED_ORIGINS":"https://a.test","AUTO_LIVES_BACKEND_URL":"https://b.test","X":"y"}');
    const env: NodeJS.ProcessEnv = {};

    const result = applyPackagedEnvironment(dir, env);

    expect(env).toEqual({
      ALLOWED_ORIGINS: 'https://a.test',
      AUTO_LIVES_BACKEND_URL: 'https://b.test',
    });
    expect(result.applied).toEqual(['ALLOWED_ORIGINS', 'AUTO_LIVES_BACKEND_URL']);
  });

  it('treats a missing file as no error', () => {
    const result = applyPackagedEnvironment(dir, {});

    expect(result.applied).toEqual([]);
    expect(result.error).toBeUndefined();
  });

  it.each(['not json', 'null', '[]', '5', '{"ALLOWED_ORIGINS":5}'])('survives %p', (content) => {
    write(content);
    const env: NodeJS.ProcessEnv = {};

    expect(() => applyPackagedEnvironment(dir, env)).not.toThrow();
    expect(env).toEqual({});
  });

  it('reports an error for malformed or non-object content', () => {
    write('null');
    expect(applyPackagedEnvironment(dir, {}).error).toBeDefined();
    write('not json');
    expect(applyPackagedEnvironment(dir, {}).error).toBeDefined();
  });

  it('ignores prototype-named keys', () => {
    write('{"__proto__":"x","constructor":"x","toString":"x"}');
    const env: NodeJS.ProcessEnv = {};

    expect(() => applyPackagedEnvironment(dir, env)).not.toThrow();
    expect(env).toEqual({});
  });

  it('reports an unreadable file (a directory)', () => {
    mkdirSync(join(dir, ENVIRONMENT_FILE));

    expect(applyPackagedEnvironment(dir, {}).error).toBeDefined();
  });
});
