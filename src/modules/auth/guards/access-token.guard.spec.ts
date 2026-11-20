import { ExecutionContext } from '@nestjs/common';

import { DomainException } from '../../../common/exceptions/domain.exception';
import { AccessTokenGuard } from './access-token.guard';

const TOKEN = 'b'.repeat(43);

function contextFor(route: string, authorization?: string): ExecutionContext {
  const request = { routeOptions: { url: route }, headers: { authorization } };
  return { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
}

describe('AccessTokenGuard', () => {
  const guard = new AccessTokenGuard(TOKEN);

  it.each([`Bearer ${TOKEN}`, `bearer ${TOKEN}`, `Bearer  ${TOKEN} `])(
    'lets %j through',
    (authorization) => {
      expect(guard.canActivate(contextFor('/api/v1/shops', authorization))).toBe(true);
    },
  );

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['a wrong token', `Bearer ${'c'.repeat(43)}`],
    ['a longer token', `Bearer ${TOKEN}x`],
    ['a prefix of the token', `Bearer ${TOKEN.slice(1)}`],
    ['another scheme', `Basic ${TOKEN}`],
    ['the bare token', TOKEN],
    ['two tokens', `Bearer ${TOKEN} ${TOKEN}`],
  ])('refuses %s with UNAUTHORIZED', (_case, authorization) => {
    expect(() => guard.canActivate(contextFor('/api/v1/shops/:key', authorization))).toThrow(
      expect.objectContaining({ code: 'UNAUTHORIZED' }) as DomainException,
    );
  });

  it.each(['/api/v1/health', '/pair', '/docs', '/docs-json'])(
    'does not ask %s for a token',
    (route) => {
      expect(guard.canActivate(contextFor(route))).toBe(true);
    },
  );

  it('asks a route that only starts like health', () => {
    expect(() => guard.canActivate(contextFor('/api/v1/healthz'))).toThrow(DomainException);
  });
});
