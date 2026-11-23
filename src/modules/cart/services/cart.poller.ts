import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { BackendSessionCartGateway, SESSION_NOT_CHECKABLE } from '../../backend';
import { CART_POLL_INTERVAL_MS } from '../constants/cart.constants';
import { CartTarget } from '../models/cart-target.model';
import { CartTrack, LiveCart, NO_CART_TRACK } from '../models/live-cart.model';
import { afterFailedPoll, afterPoll } from '../utils/cart-track';

type Entry = CartTarget & {
  epoch: number;
  track: CartTrack;
  /** The backend refused this session id (400, 403, or 404/409 by shop): no more polls until the id changes or the live restarts. */
  notCheckable: boolean;
  timer: NodeJS.Timeout;
  abort: AbortController;
  polling: boolean;
};

/**
 * Polls the backend session cart of each live Shopee channel it is told about, one timer per channel
 * key, and keeps the last result in memory. A detection job tells it where a live is (`track`)
 * and where it ended (`drop`); reading never polls.
 */
@Injectable()
export class CartPoller implements OnModuleDestroy {
  private readonly logger = new Logger(CartPoller.name);
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly backend: BackendSessionCartGateway) {}

  onModuleDestroy(): void {
    for (const key of [...this.entries.keys()]) this.drop(key);
  }

  /** The cart of a channel; null when it is not polled, has no good poll yet, is not checkable, or its login ended. */
  get(key: string): LiveCart | null {
    const entry = this.entries.get(key);
    if (entry && entry.epoch !== this.backend.epoch) this.drop(key);
    return this.entries.get(key)?.track.cart ?? null;
  }

  /** The channel is live in `target`: polls it at once, then every interval. A known target changes nothing; a new session id starts afresh. */
  track(key: string, target: CartTarget): void {
    const known = this.entries.get(key);
    if (
      known &&
      known.brandId === target.brandId &&
      known.shopId === target.shopId &&
      known.sessionId === target.sessionId
    ) {
      return;
    }
    this.drop(key);
    const entry: Entry = {
      ...target,
      epoch: this.backend.epoch,
      track: NO_CART_TRACK,
      notCheckable: false,
      abort: new AbortController(),
      polling: false,
      timer: setInterval(() => void this.poll(key), CART_POLL_INTERVAL_MS),
    };
    entry.timer.unref();
    this.entries.set(key, entry);
    void this.poll(key);
  }

  drop(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    clearInterval(entry.timer);
    entry.abort.abort();
    this.entries.delete(key);
  }

  private async poll(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry || entry.polling || entry.notCheckable) return;
    if (entry.epoch !== this.backend.epoch) return this.drop(key);
    entry.polling = true;
    try {
      const answer = await this.backend.sessionCart(entry, entry.abort.signal);
      if (this.entries.get(key) !== entry || entry.epoch !== this.backend.epoch) return;
      if (answer === SESSION_NOT_CHECKABLE) {
        entry.notCheckable = true;
        entry.track = NO_CART_TRACK;
        clearInterval(entry.timer);
      } else {
        entry.track = afterPoll(entry.track, answer, new Date());
      }
    } catch (error) {
      if (this.entries.get(key) !== entry) return;
      this.logger.warn(`Cart poll of ${key} failed: ${safeErrorMessage(error)}`);
      entry.track = afterFailedPoll(entry.track);
    } finally {
      entry.polling = false;
    }
  }
}
