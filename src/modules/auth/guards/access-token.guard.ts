import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ErrorMessage } from '../../../common/constants/error-messages.constants';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { ACCESS_TOKEN } from '../constants/auth.constants';
import { bearerTokenMatches } from '../utils/bearer-token-matches';
import { requiresAccessToken } from '../utils/requires-access-token';

/**
 * A guard, not an onRequest hook like the Host/Origin check: it runs after the CORS hook, so the
 * admin page can read the 401 and pair again. CORS preflights never reach a Nest route.
 */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(@Inject(ACCESS_TOKEN) private readonly token: string) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    if (
      !requiresAccessToken(request.routeOptions.url) ||
      bearerTokenMatches(request.headers.authorization, this.token)
    ) {
      return true;
    }
    throw new DomainException(ErrorCode.UNAUTHORIZED, ErrorMessage.unauthorized);
  }
}
