import { Injectable, Logger } from '@nestjs/common';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ErrorMessage } from '../../../common/constants/error-messages.constants';
import { badRequest } from '../../../common/exceptions/bad-request';
import { DomainException } from '../../../common/exceptions/domain.exception';
import {
  INVALID_COOKIE_CHARS,
  SellerAccount,
  SellerCenterClient,
  SellerCenterUnavailableError,
  SELLER_CENTER_COOKIE_NAME,
  SELLER_CENTER_COOKIE_PREFIX,
} from '../../shopee';
import { wrappedErrorCode } from '../../../common/utils/error-chain';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import {
  PASTED_COOKIE_PREFIX,
  SELLER_CENTER_COOKIE_PATTERN,
} from '../constants/seller-cookie.constants';
import { SellerAccountDto } from '../dtos/seller-account.dto';
import { VerifiedCookie } from '../models/seller-account.model';
import { ShopCookieService } from './shop-cookie.service';

/** Checks a pasted Seller Center cookie and keeps it on this machine; the cookie never leaves it. */
@Injectable()
export class SellerAccountService {
  private readonly logger = new Logger(SellerAccountService.name);

  constructor(
    private readonly sellerCenter: SellerCenterClient,
    private readonly shopCookies: ShopCookieService,
  ) {}

  /** Stores the verified cookie under its user id, replacing an expired one, and returns the account. */
  async register(pasted: string): Promise<SellerAccountDto> {
    const { cookie, account } = await this.verify(pasted);
    await this.shopCookies.remember(cookie, account.user_id);
    return { ...account, name: account.username || String(account.user_id) };
  }

  /** Keeps only SPC_SC_SESSION, the one cookie the stream API needs, and checks it with Seller Center. */
  private async verify(pasted: string): Promise<VerifiedCookie> {
    const cookie = extractSellerCookie(pasted);
    let account: SellerAccount | null;
    try {
      account = await this.sellerCenter.account(cookie);
    } catch (error) {
      if (!(error instanceof SellerCenterUnavailableError)) {
        throw error;
      }
      const code = wrappedErrorCode(error);
      this.logger.warn(
        `Seller Center login check failed: ${safeErrorMessage(error)}${code ? ` (${code})` : ''}`,
      );
      throw new DomainException(
        ErrorCode.SELLER_CENTER_UNAVAILABLE,
        ErrorMessage.sellerCenterUnreachable,
      );
    }
    if (!account) {
      throw badRequest(ErrorMessage.cookieRejected);
    }
    return { cookie, account };
  }
}

export function extractSellerCookie(pasted: string): string {
  const header = pasted.trim();
  const match = SELLER_CENTER_COOKIE_PATTERN.exec(
    header.startsWith(PASTED_COOKIE_PREFIX) ? header.slice(PASTED_COOKIE_PREFIX.length) : header,
  );
  if (!match) {
    throw badRequest(ErrorMessage.cookieWithoutSession(SELLER_CENTER_COOKIE_NAME));
  }
  if (INVALID_COOKIE_CHARS.test(match[1])) {
    throw badRequest(ErrorMessage.cookieInvalidCharacters);
  }
  return `${SELLER_CENTER_COOKIE_PREFIX}${match[1]}`;
}
