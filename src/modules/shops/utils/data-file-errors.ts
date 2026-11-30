import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { DomainException } from '../../../common/exceptions/domain.exception';

/** shopee_cookies.json cannot be read: that is not a missing cookie. */
export const isCookieStoreUnreadable = (error: unknown): boolean =>
  error instanceof DomainException && error.code === ErrorCode.COOKIES_FILE_UNREADABLE;
