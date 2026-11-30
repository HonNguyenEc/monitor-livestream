import { HttpStatus, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ErrorMessage } from '../../../common/constants/error-messages.constants';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { maskEmail, maskUrl } from '../../../common/utils/mask';
import { AuthenticatedBackendTransport } from '../clients/authenticated-backend.transport';
import { BackendHttpClient } from '../clients/backend-http.client';
import { BackendConfig, backendConfig } from '../config/backend.config';
import {
  ME_ACCESS_PATH,
  MSG_LOG_BACKEND_URL_INVALID,
  MSG_LOG_BACKEND_URL_NOT_SECURE,
  MSG_LOG_CHECK_BACKEND_URL,
  NO_HTTP_STATUS,
} from '../constants/backend.constants';
import { BackendSessionDto } from '../dtos/backend-session.dto';
import { BackendRequestError } from '../errors/backend-request.error';
import { BackendSessionRepository } from '../repositories/backend-session.repository';
import { apiUrl, isSecureBaseUrl } from '../utils/backend-url';
import { readAccess } from '../utils/backend-values';

const REFUSED_TOKEN_STATUSES: readonly number[] = [HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN];

/** The livestream-backend session the admin pushes: take it, forget it, and keep it across restarts. */
@Injectable()
export class BackendSessionService implements OnModuleInit {
  private readonly logger = new Logger(BackendSessionService.name);
  // Bumped by every push and forget: a check that a newer call overtook must not install its session.
  private latestCall = 0;

  constructor(
    @Inject(backendConfig.KEY) private readonly config: BackendConfig,
    private readonly http: BackendHttpClient,
    private readonly repository: BackendSessionRepository,
    private readonly transport: AuthenticatedBackendTransport,
  ) {}

  async onModuleInit(): Promise<void> {
    const stored = await this.repository.load();
    // Tokens of another backend are useless once AUTO_LIVES_BACKEND_URL points elsewhere.
    if (stored?.base_url === this.config.baseUrl) {
      // A session saved before the https rule must not keep sending tokens in the clear.
      if (isSecureBaseUrl(stored.base_url)) {
        this.transport.adopt(stored);
      } else {
        this.logger.warn(MSG_LOG_BACKEND_URL_NOT_SECURE);
      }
    } else if (stored) {
      this.logger.log(
        `Stored session of ${maskUrl(stored.base_url)} ignored: the service uses ${maskUrl(this.config.url)}`,
      );
    }
  }

  get backendUrl(): string {
    return this.transport.baseUrl ?? this.config.baseUrl ?? this.config.url;
  }

  /**
   * Takes the pushed session after GET /auth/me/access accepts its access token. Returns true when
   * the account changed (none before, or another user_id), so what was synced belongs to another
   * account; false also when a newer push or a forget arrived during the check, which then wins. Throws DomainException BACKEND_SESSION_REJECTED or BACKEND_LOGIN_FAILED and keeps the
   * current session; an unexpected error passes through. The tokens are never logged.
   */
  async connect(input: BackendSessionDto): Promise<boolean> {
    const call = ++this.latestCall;
    const baseUrl = this.checkedBaseUrl();
    const { access_token, refresh_token } = input;
    const before = this.transport.current();
    if (before?.access_token === access_token && before.refresh_token === refresh_token) {
      return false;
    }
    const access = await this.readAccess(baseUrl, access_token);
    if (call !== this.latestCall) return false;
    // Read again: a refused refresh or another push may have landed during the check.
    const current = this.transport.current();
    const sameAccount = current?.base_url === baseUrl && current.user.id === access.id;
    const session = {
      base_url: baseUrl,
      access_token,
      refresh_token,
      user: {
        id: access.id,
        email: input.email ?? (sameAccount ? current.user.email : ''),
        name: input.name ?? (sameAccount ? current.user.name : ''),
        role: access.role,
      },
    };
    if (sameAccount) {
      this.transport.replace(session);
    } else {
      this.transport.adopt(session);
      this.logger.log(`Session of ${maskEmail(session.user.email)} at ${maskUrl(baseUrl)}`);
    }
    await this.repository.storeQuietly(session);
    return !sameAccount;
  }

  // Local only: the backend's /auth/logout revokes the account's refresh tokens on every device.
  async disconnect(): Promise<void> {
    this.latestCall += 1;
    const previous = this.transport.current();
    this.transport.adopt(null);
    try {
      await this.repository.store(null);
    } catch (error) {
      // The file would bring the session back after a restart, so it has not been forgotten.
      this.transport.restoreIfEmpty(previous);
      throw error;
    }
    if (previous) this.logger.log('Session forgotten');
  }

  private checkedBaseUrl(): string {
    const baseUrl = this.config.baseUrl;
    if (!baseUrl) {
      this.logger.warn(MSG_LOG_BACKEND_URL_INVALID);
      throw loginFailed(ErrorMessage.backendUrlInvalid);
    }
    if (!isSecureBaseUrl(baseUrl)) {
      this.logger.warn(MSG_LOG_BACKEND_URL_NOT_SECURE);
      throw loginFailed(ErrorMessage.backendUrlNotSecure);
    }
    return baseUrl;
  }

  private async readAccess(baseUrl: string, token: string): Promise<{ id: number; role: string }> {
    let answer: unknown;
    try {
      answer = await this.http.request('GET', apiUrl(baseUrl, ME_ACCESS_PATH), { token });
    } catch (error) {
      if (!(error instanceof BackendRequestError)) {
        throw error;
      }
      throw this.checkFailure(error);
    }
    const access = readAccess(answer);
    if (!access) {
      throw loginFailed(ErrorMessage.backendAnswerInvalid);
    }
    return access;
  }

  private checkFailure(error: BackendRequestError): DomainException {
    if (REFUSED_TOKEN_STATUSES.includes(error.status)) {
      return new DomainException(
        ErrorCode.BACKEND_SESSION_REJECTED,
        ErrorMessage.backendSessionRejected,
      );
    }
    if (error.status === NO_HTTP_STATUS) {
      this.logger.warn(
        `Backend session check got no answer: ${safeErrorMessage(error.cause ?? error)}; ${MSG_LOG_CHECK_BACKEND_URL}`,
      );
      return loginFailed(ErrorMessage.backendUnreachable);
    }
    return loginFailed(ErrorMessage.backendAnswered(error.status, error.remoteMessage));
  }
}

function loginFailed(message: string): DomainException {
  return new DomainException(ErrorCode.BACKEND_LOGIN_FAILED, message);
}
