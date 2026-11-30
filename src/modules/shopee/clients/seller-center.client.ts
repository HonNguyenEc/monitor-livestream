import { HttpStatus, Injectable } from '@nestjs/common';

import { getJson, JsonResponse } from '../../../common/http/get-json';
import { toSafeId } from '../../../common/utils/to-safe-id';
import {
  MSG_SELLER_CENTER_NO_ANSWER,
  msgSellerCenterAnswered,
  SELLER_CENTER_LOGIN_URL,
  SELLER_CENTER_SESSION_INFO_URL,
  SELLER_CENTER_TIMEOUT_MS,
  SHOPEE_HEADERS,
  SHOPEE_LIVE_BASE_URL,
  SHOPEE_ONGOING_PATH,
  SHOPEE_SHARE_REFERER,
} from '../constants/seller-center.constants';
import { SellerCenterUnavailableError } from '../errors/seller-center-unavailable.error';
import { SellerAccount } from '../models/seller-account.model';
import { isLoginOutage } from '../utils/login-outage';
import { sellerCenterHeaders } from '../utils/seller-center-headers';
import { textOf } from '../../../common/utils/text-of';

export interface LoginLookup extends JsonResponse {
  /** Null unless the login answered 200 with a safe id. */
  userId: number | null;
}

/** Every call to Shopee: the Seller Center login and session info, and the public live pages. */
@Injectable()
export class SellerCenterClient {
  /**
   * The account behind `cookie`, or null when Seller Center answers without one (expired or wrong cookie).
   * Throws SellerCenterUnavailableError when no usable answer came (any failure of the call, 5xx, 429
   * or a 200 whose body is not JSON), so an outage is not reported as a rejected cookie.
   */
  async account(cookie: string): Promise<SellerAccount | null> {
    let login: LoginLookup;
    try {
      login = await this.loginUserId(cookie, SELLER_CENTER_TIMEOUT_MS);
    } catch (error) {
      throw new SellerCenterUnavailableError(MSG_SELLER_CENTER_NO_ANSWER, { cause: error });
    }
    if (isLoginOutage(login.status, login.invalidBody)) {
      throw new SellerCenterUnavailableError(msgSellerCenterAnswered(login.status));
    }
    if (login.userId === null) return null;
    return {
      user_id: login.userId,
      shop_id: toSafeId(login.data.shopid),
      username: textOf(login.data.username),
    };
  }

  /** The login check (`seller_center_account` in livestream_qc/resolvers.py); status and body flags let the caller tell an outage from a rejection. Network errors throw. */
  async loginUserId(cookie: string, timeoutMs: number, signal?: AbortSignal): Promise<LoginLookup> {
    const { status, data, invalidBody } = await getJson(
      SELLER_CENTER_LOGIN_URL,
      sellerCenterHeaders(cookie),
      timeoutMs,
      signal,
    );
    return {
      status,
      data,
      invalidBody,
      userId: status === HttpStatus.OK ? toSafeId(data.id) : null,
    };
  }

  ongoingLive(userId: number, timeoutMs: number, signal?: AbortSignal): Promise<JsonResponse> {
    return getJson(
      `${SHOPEE_LIVE_BASE_URL}${SHOPEE_ONGOING_PATH}${userId}`,
      { ...SHOPEE_HEADERS, referer: SHOPEE_SHARE_REFERER },
      timeoutMs,
      signal,
    );
  }

  sessionInfo(
    sessionId: number,
    cookie: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<JsonResponse> {
    return getJson(
      `${SELLER_CENTER_SESSION_INFO_URL}${sessionId}`,
      sellerCenterHeaders(cookie),
      timeoutMs,
      signal,
    );
  }
}
