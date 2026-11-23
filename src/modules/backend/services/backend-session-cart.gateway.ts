import { Injectable } from '@nestjs/common';

import { BackendApiClient } from '../clients/backend-api.client';
import { BackendLoginState } from '../models/backend-login-state.model';
import { SessionCartResult } from '../models/session-cart-answer.model';

/** What the cart poller may use of the backend: the login epoch and the session cart read. */
@Injectable()
export class BackendSessionCartGateway {
  constructor(
    private readonly login: BackendLoginState,
    private readonly api: BackendApiClient,
  ) {}

  /** The login now; a cart read under another epoch belongs to a login that ended. */
  get epoch(): number {
    return this.login.epoch;
  }

  /** Throws BackendAuthError or BackendRequestError; see BackendApiClient.sessionCart. */
  sessionCart(
    brandId: string,
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<SessionCartResult> {
    return this.api.sessionCart(brandId, sessionId, signal);
  }
}
