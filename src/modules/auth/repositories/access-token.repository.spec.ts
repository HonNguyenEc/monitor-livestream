import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createDataDir, removeDataDir } from '../../../../test/helpers/data-dir';
import { ACCESS_TOKEN_FILE, ACCESS_TOKEN_PATTERN } from '../constants/auth.constants';
import { AccessTokenRepository } from './access-token.repository';

const STORED_TOKEN = 'a'.repeat(43);

describe('AccessTokenRepository', () => {
  let dir: string;
  let repository: AccessTokenRepository;

  const file = (): string => join(dir, ACCESS_TOKEN_FILE);
  const storedToken = async (): Promise<unknown> =>
    JSON.parse(await readFile(file(), 'utf8')).token;

  beforeEach(async () => {
    dir = await createDataDir({});
    repository = new AccessTokenRepository(dir);
  });

  afterEach(() => removeDataDir(dir));

  it('creates a random base64url token and saves it', async () => {
    const token = await repository.loadOrCreate();

    expect(token).toMatch(ACCESS_TOKEN_PATTERN);
    expect(token).toHaveLength(43);
    await expect(storedToken()).resolves.toBe(token);
  });

  it('reuses the saved token across starts', async () => {
    const first = await repository.loadOrCreate();

    await expect(new AccessTokenRepository(dir).loadOrCreate()).resolves.toBe(first);
  });

  it('reads a token written by hand', async () => {
    await writeFile(file(), JSON.stringify({ token: STORED_TOKEN }));

    await expect(repository.loadOrCreate()).resolves.toBe(STORED_TOKEN);
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['a list', '[]'],
    ['a missing token', '{}'],
    ['a short token', JSON.stringify({ token: 'short' })],
    ['a token with other characters', JSON.stringify({ token: `${'a'.repeat(43)}<` })],
  ])('replaces %s with a new token', async (_case, text) => {
    await writeFile(file(), text);

    const token = await repository.loadOrCreate();

    expect(token).toMatch(ACCESS_TOKEN_PATTERN);
    await expect(storedToken()).resolves.toBe(token);
  });

  it('keeps an unreadable file and uses a token for this run only', async () => {
    // A folder in place of the file makes the read fail with an I/O error, as a locked file does.
    await mkdir(file());

    const token = await repository.loadOrCreate();

    expect(token).toMatch(ACCESS_TOKEN_PATTERN);
    expect((await stat(file())).isDirectory()).toBe(true);
    expect(await readdir(dir)).toEqual([ACCESS_TOKEN_FILE]);
  });
});
