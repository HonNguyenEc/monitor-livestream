import { Injectable } from '@nestjs/common';

import { AsyncLock } from '../../../common/concurrency/async-lock';
import { pythonStr } from '../../../common/utils/python-values';
import { CookieStore } from '../models/cookie-store.model';
import { CookieRepository } from '../repositories/cookie.repository';
import { isCookieStoreUnreadable } from '../utils/data-file-errors';

/** Owns shopee_cookies.json: one Seller Center cookie per Shopee user_id. */
@Injectable()
export class ShopCookieService {
  // Serializes the read-modify-write of the file, so two cookies saved together both land.
  private readonly writeLock = new AsyncLock();

  constructor(private readonly cookieRepository: CookieRepository) {}

  /** For display: an unreadable file reads as no stored cookies. Never write the result back. */
  async peek(): Promise<CookieStore> {
    try {
      return await this.cookieRepository.load();
    } catch (error) {
      if (isCookieStoreUnreadable(error)) {
        return {};
      }
      throw error;
    }
  }

  /** The store a write decision depends on; throws when the file cannot be read. */
  load(): Promise<CookieStore> {
    return this.cookieRepository.load();
  }

  /** Replaces the cookie of `userId`; throws COOKIES_FILE_UNREADABLE without touching the file. */
  remember(cookie: string, userId: number): Promise<void> {
    return this.writeLock.run(async () => {
      const cookies = await this.cookieRepository.load();
      cookies[pythonStr(userId)] = cookie;
      await this.cookieRepository.save(cookies);
    });
  }
}
