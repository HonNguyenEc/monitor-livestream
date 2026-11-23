import { HttpStatus, Injectable } from '@nestjs/common';

import {
  BOARD_DATE_PARAM,
  BOARD_PATH,
  BRANDS_PATH,
  CHANNELS_PATH,
  PLAY_URL_SESSION_PARAM,
  playUrlPath,
  sessionCartPath,
  SHOP_ID_PARAM,
  SHOP_SESSION_CART_PATH,
} from '../constants/backend.constants';
import { AuthenticatedBackendTransport } from './authenticated-backend.transport';
import { BackendChannel } from '../models/backend-channel.model';
import { BackendBrand } from '../models/backend-brand.model';
import { BackendSchedule } from '../models/backend-schedule.model';
import { BackendAuthError } from '../errors/backend-auth.error';
import { BackendRequestError } from '../errors/backend-request.error';
import { PlayUrlAnswer } from '../models/play-url-answer.model';
import { SESSION_NOT_CHECKABLE, SessionCartResult } from '../models/session-cart-answer.model';
import {
  readBoard,
  readBrands,
  readChannels,
  readPlayUrl,
  readSessionCart,
} from '../utils/backend-answers';

const NOT_CHECKABLE_STATUSES: readonly number[] = [HttpStatus.BAD_REQUEST, HttpStatus.FORBIDDEN];
const SHOP_NOT_CHECKABLE_STATUSES: readonly number[] = [
  ...NOT_CHECKABLE_STATUSES,
  HttpStatus.NOT_FOUND,
  HttpStatus.CONFLICT,
];

/**
 * The reads the QC tool makes of livestream-backend, as in `BackendClient` of backend_client.py.
 * Each throws BackendAuthError without a login, BackendRequestError for a failed or unusable answer.
 */
@Injectable()
export class BackendApiClient {
  constructor(private readonly transport: AuthenticatedBackendTransport) {}

  /** The brands the logged-in account can see; the backend scopes the list. */
  async brands(): Promise<BackendBrand[]> {
    return readBrands(await this.transport.get(BRANDS_PATH));
  }

  /** The manual and brand TikTok channels the logged-in account can see; the backend scopes the list. */
  async channels(): Promise<BackendChannel[]> {
    return readChannels(await this.transport.get(CHANNELS_PATH));
  }

  /** The schedules of every brand the account can see on `day` (YYYY-MM-DD), grouped by brand id. */
  async board(day: string): Promise<Map<string, BackendSchedule[]>> {
    return readBoard(await this.transport.get(BOARD_PATH, { [BOARD_DATE_PARAM]: day }));
  }

  /** Signed pull URL of a brand's session; an empty `sessionId` means the brand's current one. */
  async playUrl(
    brandId: string,
    sessionId: string,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<PlayUrlAnswer> {
    const query = { [PLAY_URL_SESSION_PARAM]: sessionId };
    return readPlayUrl(await this.transport.get(playUrlPath(brandId), query, timeoutMs, signal));
  }

  /** What is in the cart of a live session; SESSION_NOT_CHECKABLE on a 400 or 403, which no retry changes. */
  sessionCart(
    brandId: string,
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<SessionCartResult> {
    return this.readCart(sessionCartPath(brandId), {}, sessionId, NOT_CHECKABLE_STATUSES, signal);
  }

  /** The same read by Shopee shop id; a 404 (no brand holds the shop) or 409 (several do) is not checkable too. */
  shopSessionCart(
    shopId: number,
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<SessionCartResult> {
    return this.readCart(
      SHOP_SESSION_CART_PATH,
      { [SHOP_ID_PARAM]: String(shopId) },
      sessionId,
      SHOP_NOT_CHECKABLE_STATUSES,
      signal,
    );
  }

  private async readCart(
    path: string,
    query: Record<string, string>,
    sessionId: string,
    notCheckable: readonly number[],
    signal?: AbortSignal,
  ): Promise<SessionCartResult> {
    try {
      return readSessionCart(
        await this.transport.get(
          path,
          { ...query, [PLAY_URL_SESSION_PARAM]: sessionId },
          undefined,
          signal,
        ),
      );
    } catch (error) {
      const refused =
        error instanceof BackendRequestError &&
        !(error instanceof BackendAuthError) &&
        notCheckable.includes(error.status);
      if (refused) return SESSION_NOT_CHECKABLE;
      throw error;
    }
  }
}
