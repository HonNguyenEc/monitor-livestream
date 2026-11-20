import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpStatus, Logger } from '@nestjs/common';

import { DomainException } from '../../../common/exceptions/domain.exception';
import { AuthenticatedBackendTransport } from '../clients/authenticated-backend.transport';
import { BackendHttpClient } from '../clients/backend-http.client';
import { toBackendConfig } from '../config/backend.config';
import { NO_HTTP_STATUS, SESSION_FILE } from '../constants/backend.constants';
import { BackendAnswerError } from '../errors/backend-answer.error';
import { BackendAuthError } from '../errors/backend-auth.error';
import { BackendRequestError } from '../errors/backend-request.error';
import { BackendSession } from '../models/backend-session.model';
import { BackendSessionRepository } from '../repositories/backend-session.repository';
import { BackendSessionService } from './backend-session.service';
import { createDataDir, removeDataDir } from '../../../../test/helpers/data-dir';

const BASE_URL = 'https://backend.test';
const ACCESS_URL = `${BASE_URL}/api/v1/auth/me/access`;
const REFRESH_URL = `${BASE_URL}/api/v1/auth/refresh`;
const BRANDS_URL = `${BASE_URL}/api/v1/brands`;
const USER = { id: 7, email: 'admin@example.com', name: 'Admin', role: 'admin' };
const ACCESS = { user_id: 7, role: 'admin', all_brands: false, brand_ids: ['b1'], pages: [] };
const INPUT = { access_token: 'a1', refresh_token: 'r1', email: USER.email, name: USER.name };
const STORED = { base_url: BASE_URL, access_token: 'a1', refresh_token: 'r1', user: USER };
const RENEWED = { access_token: 'a2', refresh_token: 'r2' };

type Answer = unknown;

interface Routes {
  access?: () => Promise<unknown>;
  refresh?: () => Promise<unknown>;
  /** Answer of a GET sent with `token`; defaults to 401 for the stored token a1, else [token]. */
  get?: (token: string) => Promise<unknown>;
}

const unauthorized = (): BackendRequestError =>
  new BackendRequestError('x', HttpStatus.UNAUTHORIZED);

const settle = (answer: Answer): Promise<unknown> =>
  answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);

/** A promise plus the function that settles it later. */
function deferred(): { promise: Promise<unknown>; settle: (answer: Answer) => void } {
  let settleLater: (answer: Answer) => void = () => undefined;
  const promise = new Promise((resolve, reject) => {
    settleLater = (answer) => (answer instanceof Error ? reject(answer) : resolve(answer));
  });
  return { promise, settle: settleLater };
}

const tick = (): Promise<void> => new Promise(setImmediate);

async function waitUntil(check: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await check();
    } catch (error) {
      if (attempt >= 100) throw error;
      await new Promise((done) => setTimeout(done, 20));
    }
  }
}

describe('BackendSessionService with its transport', () => {
  let dir: string;
  let request: jest.Mock;
  let service: BackendSessionService;
  let transport: AuthenticatedBackendTransport;
  let repository: BackendSessionRepository;

  const sessionFile = (): string => join(dir, SESSION_FILE);
  const storedSession = async (): Promise<unknown> =>
    JSON.parse(await readFile(sessionFile(), 'utf8'));
  const expectNoSessionFile = (): Promise<void> =>
    expect(readFile(sessionFile())).rejects.toMatchObject({ code: 'ENOENT' });
  const refreshCalls = (): unknown[][] =>
    request.mock.calls.filter(([, url]) => url === REFRESH_URL);

  const route = (routes: Routes): void => {
    request.mockImplementation((_method: string, url: string, options: { token?: string }) => {
      if (url === ACCESS_URL) return (routes.access ?? (() => settle(ACCESS)))();
      if (url === REFRESH_URL) return (routes.refresh ?? (() => settle(RENEWED)))();
      const token = options.token ?? '';
      if (routes.get) return routes.get(token);
      return settle(token === STORED.access_token ? unauthorized() : [token]);
    });
  };

  const start = async (url = BASE_URL): Promise<BackendSessionService> => {
    const http = { request } as unknown as BackendHttpClient;
    repository = new BackendSessionRepository(dir);
    transport = new AuthenticatedBackendTransport(http, repository);
    service = new BackendSessionService(toBackendConfig(url), http, repository, transport);
    await service.onModuleInit();
    return service;
  };

  const startLoggedIn = async (): Promise<BackendSessionService> => {
    await writeFile(sessionFile(), JSON.stringify(STORED));
    return start();
  };

  /** Settles once the next write of the session file is over; reading the file meanwhile would hold it open and make Windows refuse the rename. */
  const nextStore = (): Promise<void> => {
    const original = repository.storeQuietly.bind(repository);
    return new Promise((done) => {
      jest.spyOn(repository, 'storeQuietly').mockImplementationOnce(async (session) => {
        await original(session);
        done();
      });
    });
  };

  const connectError = async (code: string, input: object = INPUT): Promise<DomainException> => {
    const error = await service.connect(input as typeof INPUT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).code).toBe(code);
    return error as DomainException;
  };

  beforeEach(async () => {
    dir = await createDataDir({});
    request = jest.fn();
  });

  afterEach(() => removeDataDir(dir));

  describe('connect', () => {
    it('checks the access token, stores the session and answers that the account changed', async () => {
      await start(`${BASE_URL}/api/v1/`);
      route({});

      expect(await service.connect(INPUT)).toBe(true);

      expect(request).toHaveBeenCalledWith('GET', ACCESS_URL, { token: 'a1' });
      expect(transport.connected).toBe(true);
      expect(transport.user).toEqual(USER);
      expect(await storedSession()).toEqual(STORED);
    });

    it.each(['shop', 'super_admin'])('accepts an account of role %s', async (role) => {
      await start();
      route({ access: () => settle({ ...ACCESS, role }) });

      await service.connect(INPUT);

      expect(transport.user?.role).toBe(role);
    });

    it('stores empty hints when the push has none', async () => {
      await start();
      route({});

      await service.connect({ access_token: 'a1', refresh_token: 'r1' });

      expect(transport.user).toEqual({ ...USER, email: '', name: '' });
    });

    it.each([HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN])(
      'answers BACKEND_SESSION_REJECTED when me/access answers %p, and stores nothing',
      async (status) => {
        await start();
        route({ access: () => settle(new BackendRequestError('x', status)) });

        const { message } = await connectError('BACKEND_SESSION_REJECTED');

        expect(message).toContain('đăng nhập lại trang admin');
        expect(transport.connected).toBe(false);
        await expectNoSessionFile();
      },
    );

    it.each([
      ['no answer', new BackendRequestError('x', NO_HTTP_STATUS), 'Không kết nối được backend'],
      ['another error', new BackendRequestError('x', 500, 'down'), 'HTTP 500: down'],
      ['an answer without user_id', { role: 'admin' }, 'không hợp lệ'],
      ['an answer without role', { user_id: 7 }, 'không hợp lệ'],
    ])('answers BACKEND_LOGIN_FAILED for %s', async (_case, answer, text) => {
      await start();
      route({ access: () => settle(answer) });

      expect((await connectError('BACKEND_LOGIN_FAILED')).message).toContain(text);
      expect(transport.connected).toBe(false);
    });

    it('keeps the current session when a push is refused', async () => {
      await startLoggedIn();
      route({ access: () => settle(unauthorized()) });

      await connectError('BACKEND_SESSION_REJECTED', { ...INPUT, access_token: 'a5' });

      expect(transport.current()).toMatchObject({ access_token: 'a1' });
      expect(await storedSession()).toEqual(STORED);
    });

    it('refuses an AUTO_LIVES_BACKEND_URL that is not http(s) without calling out', async () => {
      await start('backend.test');

      const { message } = await connectError('BACKEND_LOGIN_FAILED');

      expect(message).toContain('quản trị viên');
      expect(message).not.toContain('.env');
      expect(request).not.toHaveBeenCalled();
    });

    it.each(['http://backend.test', 'http://10.0.0.5:8000', 'http://127.evil.test'])(
      'refuses plain http to another machine (%s) without calling out',
      async (url) => {
        await start(url);

        const { message } = await connectError('BACKEND_LOGIN_FAILED');

        expect(message).toContain('https://');
        expect(request).not.toHaveBeenCalled();
      },
    );

    it.each([
      'http://localhost:8000',
      'http://127.0.0.1:8000',
      'http://127.1.2.3',
      'http://[::1]:8000',
    ])('accepts plain http to this machine (%s)', async (url) => {
      await start(url);
      request.mockResolvedValue(ACCESS);

      await service.connect(INPUT);

      expect(transport.connected).toBe(true);
    });

    it('passes on an unexpected error from the check', async () => {
      await start();
      request.mockRejectedValue(new TypeError('bug'));

      await expect(service.connect(INPUT)).rejects.toBeInstanceOf(TypeError);
    });

    it('keeps a session whose file cannot be saved', async () => {
      await start();
      route({});
      jest.spyOn(repository, 'store').mockRejectedValue(new Error('EPERM'));

      await service.connect(INPUT);

      expect(transport.connected).toBe(true);
    });

    it('does nothing and calls nothing for the token pair it already has', async () => {
      await startLoggedIn();
      const before = transport.epoch;

      expect(await service.connect(INPUT)).toBe(false);

      expect(request).not.toHaveBeenCalled();
      expect(transport.epoch).toBe(before);
    });

    it('swaps in newer tokens of the same account and keeps the epoch and the hints', async () => {
      await startLoggedIn();
      route({});
      const before = transport.epoch;

      expect(await service.connect({ access_token: 'a2', refresh_token: 'r2' })).toBe(false);

      expect(transport.epoch).toBe(before);
      expect(transport.user).toEqual(USER);
      expect(await storedSession()).toEqual({ ...STORED, ...RENEWED });
    });

    it('takes the new hints of the same account', async () => {
      await startLoggedIn();
      route({});

      await service.connect({ ...INPUT, access_token: 'a2', name: 'Renamed' });

      expect(transport.user).toEqual({ ...USER, name: 'Renamed' });
    });

    it('ends the epoch and answers true for another account', async () => {
      await startLoggedIn();
      route({ access: () => settle({ ...ACCESS, user_id: 8, role: 'shop' }) });
      const before = transport.epoch;
      const input = { access_token: 'a8', refresh_token: 'r8', email: 'shop@example.com' };

      expect(await service.connect(input)).toBe(true);

      expect(transport.epoch).toBe(before + 1);
      expect(transport.user).toEqual({ id: 8, email: 'shop@example.com', name: '', role: 'shop' });
    });
  });

  describe('a push overtaken by a newer call', () => {
    it('is dropped when a disconnect arrives during its check', async () => {
      await start();
      const check = deferred();
      route({ access: () => check.promise });
      const push = service.connect(INPUT);
      await tick();

      await service.disconnect();
      check.settle(ACCESS);

      expect(await push).toBe(false);
      expect(transport.connected).toBe(false);
      await expectNoSessionFile();
    });

    it('loses to a later push that finished first', async () => {
      await start();
      const first = deferred();
      route({ access: () => first.promise });
      const older = service.connect(INPUT);
      await tick();
      route({ access: () => settle({ ...ACCESS, user_id: 8 }) });
      const stored = nextStore();
      expect(await service.connect({ access_token: 'a8', refresh_token: 'r8' })).toBe(true);
      await stored;

      first.settle(ACCESS);

      expect(await older).toBe(false);
      expect(transport.user?.id).toBe(8);
    });
  });

  describe('stored session', () => {
    it('is used when it belongs to the configured backend', async () => {
      await startLoggedIn();
      expect(transport.connected).toBe(true);
    });

    it('is ignored, and logged once with masked URLs, for another backend', async () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      await writeFile(
        sessionFile(),
        JSON.stringify({ ...STORED, base_url: 'http://other-backend.example' }),
      );
      await start();
      expect(transport.connected).toBe(false);
      const lines = log.mock.calls
        .map((call) => String(call[0]))
        .filter((l) => l.includes('ignored'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toContain('other-backend');
    });

    it('is not used over plain http to another machine, even for the configured backend', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const remote = 'http://remote-backend.example';
      await writeFile(sessionFile(), JSON.stringify({ ...STORED, base_url: remote }));
      await start(remote);
      expect(transport.connected).toBe(false);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['without a refresh token', JSON.stringify({ ...STORED, refresh_token: '' })],
      ['that is not JSON', '{'],
    ])('is ignored %s', async (_case, text) => {
      await writeFile(sessionFile(), text);
      await start();
      expect(transport.connected).toBe(false);
    });
  });

  describe('disconnect', () => {
    it('deletes the stored session', async () => {
      await startLoggedIn();

      await service.disconnect();

      expect(transport.connected).toBe(false);
      await expectNoSessionFile();
    });

    it('succeeds again without a session', async () => {
      await startLoggedIn();

      await service.disconnect();
      await service.disconnect();

      expect(transport.connected).toBe(false);
      expect(request).not.toHaveBeenCalled();
    });

    it('stays connected and fails when the file cannot be deleted', async () => {
      await startLoggedIn();
      jest.spyOn(repository, 'store').mockRejectedValue(new Error('EBUSY'));

      await expect(service.disconnect()).rejects.toThrow('EBUSY');

      expect(transport.connected).toBe(true);
    });
  });

  describe('epoch', () => {
    it('changes on a first session, another account, a disconnect and a refused refresh', async () => {
      await start();
      let userId = 7;
      route({ access: () => settle({ ...ACCESS, user_id: userId }) });
      const seen = [transport.epoch];

      await service.connect(INPUT);
      seen.push(transport.epoch);
      userId = 8;
      await service.connect({ ...INPUT, access_token: 'a8' });
      seen.push(transport.epoch);
      await service.disconnect();
      seen.push(transport.epoch);
      userId = 7;
      await service.connect(INPUT);
      seen.push(transport.epoch);
      route({ refresh: () => settle(unauthorized()) });
      await transport.get('/brands').catch(() => undefined);
      seen.push(transport.epoch);

      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).toEqual([...seen].sort((a, b) => a - b));
    });

    it('stays the same when the tokens rotate', async () => {
      await startLoggedIn();
      route({});
      const before = transport.epoch;

      await transport.get('/brands');

      expect(await storedSession()).toMatchObject(RENEWED);
      expect(transport.epoch).toBe(before);
    });
  });

  describe('one deadline for a request, its refresh and its retry', () => {
    it('gives the first try and the retry the same signal', async () => {
      await startLoggedIn();
      route({});

      await transport.get('/brands', {}, 5000);

      const gets = request.mock.calls.filter(([method]) => method === 'GET');
      expect(gets).toHaveLength(2);
      expect(gets[0][2].signal).toBe(gets[1][2].signal);
    });

    it('stops waiting for the refresh when the caller aborts, while the refresh goes on for others', async () => {
      await startLoggedIn();
      const refresh = deferred();
      let refreshAsked = false;
      route({
        refresh: () => {
          refreshAsked = true;
          return refresh.promise;
        },
      });
      const controller = new AbortController();

      const pending = transport
        .get('/brands', {}, 5000, controller.signal)
        .catch((e: unknown) => e);
      await waitUntil(async () => expect(refreshAsked).toBe(true));
      controller.abort(new Error('stopped'));

      expect(await pending).toMatchObject({ status: NO_HTTP_STATUS, cause: new Error('stopped') });
      const written = nextStore();
      refresh.settle(RENEWED);
      await written;

      expect(await storedSession()).toMatchObject(RENEWED);
    });

    it('records the epoch a refused refresh ended even when a login lands while the file is cleared', async () => {
      await startLoggedIn();
      route({ refresh: () => settle(unauthorized()) });
      const before = transport.epoch;
      const clearing = deferred();
      jest.spyOn(repository, 'storeQuietly').mockImplementation(() => clearing.promise as never);

      const pending = transport.get('/brands').catch((e: unknown) => e);
      await tick();
      transport.adopt({ ...STORED, access_token: 'a9' });
      clearing.settle(undefined);
      const error = (await pending) as BackendAuthError;

      expect(error.endedEpoch).toBe(before + 1);
      expect(transport.epoch).toBe(before + 2);
    });

    it('gives the request, its refresh wait and its retry the timeout it was asked for', async () => {
      await startLoggedIn();
      request.mockImplementation(
        (_method: string, _url: string, options: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) =>
            options.signal.addEventListener('abort', () => reject(new Error('timed out'))),
          ),
      );

      await expect(transport.get('/brands', {}, 30)).rejects.toThrow('timed out');
    });

    it('honours a budget above the 25 s default instead of capping each request', async () => {
      await startLoggedIn();
      request.mockResolvedValue([]);

      await transport.get('/brands', {}, 90_000);

      const { signal } = request.mock.calls[0][2];
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);
    });

    it('passes on a failure of the refresh wait that is not an abort, unchanged', async () => {
      await startLoggedIn();
      route({ refresh: () => settle(new BackendAnswerError('odd answer')) });

      const error = await transport.get('/brands', {}, 5000).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BackendAnswerError);
    });

    it('reports a refresh wait the budget cut short as a backend that did not answer', async () => {
      await startLoggedIn();
      route({ refresh: () => new Promise(() => undefined) });

      const error = await transport.get('/brands', {}, 50).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BackendRequestError);
      expect(error).toMatchObject({ status: NO_HTTP_STATUS });
    });
  });

  describe('get', () => {
    it('sends the query, the timeout and the access token, and counts the call', async () => {
      await startLoggedIn();
      request.mockResolvedValue([]);

      await expect(transport.get('/brands', { a: '1', b: '' }, 5000)).resolves.toEqual([]);

      expect(request).toHaveBeenCalledWith('GET', `${BRANDS_URL}?a=1`, {
        token: 'a1',
        signal: expect.any(AbortSignal),
      });
      expect(transport.recentCallCount()).toBe(1);
    });

    it('throws BackendAuthError without a login', async () => {
      await start();
      await expect(transport.get('/brands')).rejects.toBeInstanceOf(BackendAuthError);
    });

    it('refreshes once on a 401, saves the new pair and retries', async () => {
      await startLoggedIn();
      route({});

      const results = await Promise.all([transport.get('/brands'), transport.get('/brands')]);

      expect(results).toEqual([['a2'], ['a2']]);
      expect(refreshCalls()).toEqual([['POST', REFRESH_URL, { body: { refresh_token: 'r1' } }]]);
      expect(await storedSession()).toMatchObject(RENEWED);
      expect(transport.recentCallCount()).toBe(4);
    });

    it('uses the refreshed token when the session file cannot be saved', async () => {
      await startLoggedIn();
      jest.spyOn(repository, 'store').mockRejectedValue(new Error('EPERM'));
      route({});

      await expect(transport.get('/brands')).resolves.toEqual(['a2']);
    });

    it('logs out when the refresh token is rejected', async () => {
      await startLoggedIn();
      route({ refresh: () => settle(unauthorized()) });

      await expect(transport.get('/brands')).rejects.toBeInstanceOf(BackendAuthError);

      expect(transport.connected).toBe(false);
      await expectNoSessionFile();
    });

    it.each([400, 403, 503])('keeps the login when the refresh answers %p', async (status) => {
      await startLoggedIn();
      route({ refresh: () => settle(new BackendRequestError('x', status)) });

      await expect(transport.get('/brands')).rejects.toMatchObject({ status });
      expect(transport.connected).toBe(true);
    });

    it('keeps the login when the refresh answer has no token pair', async () => {
      await startLoggedIn();
      route({ refresh: () => settle({}) });

      await expect(transport.get('/brands')).rejects.toBeInstanceOf(BackendAnswerError);
      expect(transport.connected).toBe(true);
    });

    it('passes on a second 401 without refreshing again', async () => {
      await startLoggedIn();
      route({ get: () => settle(unauthorized()) });

      const error = await transport.get('/brands').catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BackendRequestError);
      expect(error).not.toBeInstanceOf(BackendAuthError);
      expect(refreshCalls()).toHaveLength(1);
    });

    it('does not refresh again for a 401 that arrives after the refresh finished', async () => {
      await startLoggedIn();
      const slowGet = deferred();
      let staleGets = 0;
      route({
        get: (token) => {
          if (token !== STORED.access_token) return settle([token]);
          staleGets += 1;
          return staleGets === 1 ? settle(unauthorized()) : slowGet.promise;
        },
      });

      const first = transport.get('/brands');
      const slow = transport.get('/brands');
      await expect(first).resolves.toEqual(['a2']);
      slowGet.settle(unauthorized());

      await expect(slow).resolves.toEqual(['a2']);
      expect(staleGets).toBe(2);
      expect(refreshCalls()).toHaveLength(1);
    });

    it.each([
      ['answers', RENEWED],
      ['is refused', unauthorized()],
    ])('retries with tokens pushed while the refresh ran and %s', async (_case, outcome) => {
      await startLoggedIn();
      const refresh = deferred();
      route({ refresh: () => refresh.promise });

      const pending = transport.get('/brands');
      await tick();
      await service.connect({ ...INPUT, access_token: 'a9' });
      refresh.settle(outcome);

      await expect(pending).resolves.toEqual(['a9']);
      expect(transport.connected).toBe(true);
      expect(await storedSession()).toMatchObject({ access_token: 'a9' });
    });

    it.each([
      ['after the file is deleted', false],
      ['while the file is being deleted', true],
    ])('does not bring back a session whose refresh answers %s', async (_case, slowClear) => {
      await startLoggedIn();
      const clearing = deferred();
      if (slowClear) {
        const store = repository.store.bind(repository);
        jest
          .spyOn(repository, 'store')
          .mockImplementation((next: BackendSession | null) =>
            clearing.promise.then(() => store(next)),
          );
      }
      const refresh = deferred();
      route({ refresh: () => refresh.promise });

      const pending = transport.get('/brands').catch((caught: unknown) => caught);
      await tick();
      const disconnect = service.disconnect();
      refresh.settle(RENEWED);
      await tick();
      clearing.settle(undefined);
      await disconnect;

      expect(await pending).toBeInstanceOf(BackendAuthError);
      expect(transport.connected).toBe(false);
      await expectNoSessionFile();
    });
  });
});
