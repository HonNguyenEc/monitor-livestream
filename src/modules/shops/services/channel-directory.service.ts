import { Injectable, Logger } from '@nestjs/common';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ErrorMessage } from '../../../common/constants/error-messages.constants';
import { Platform } from '../../../common/enums/platform.enum';
import { ShopSource } from '../../../common/enums/shop-source.enum';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { ResolveRequest } from '../../resolvers';
import { BackendSyncStore } from '../../backend';
import { Channel } from '../models/channel.model';
import { fromBackendRow, fromBrand } from '../utils/channel';
import { ShopCookieService } from './shop-cookie.service';

/** What other modules read about channels; never a DTO, never a write. */
@Injectable()
export class ChannelDirectory {
  private readonly logger = new Logger(ChannelDirectory.name);
  // Keys already reported as collisions: the monitor lists channels every few seconds.
  private readonly reportedCollisions = new Set<string>();

  constructor(
    private readonly backendStore: BackendSyncStore,
    private readonly shopCookies: ShopCookieService,
  ) {}

  /** False while the list is empty only because no sync has landed since another account's push; a missing channel then proves nothing. */
  get channelsSettled(): boolean {
    return this.backendStore.channelsSettled;
  }

  /** Manual and brand TikTok channels in the backend's order, then the Shopee Open API ones; the first of two with one key wins. */
  async channels(): Promise<Channel[]> {
    const listed = [
      ...this.backendStore.channels.map(fromBackendRow),
      ...this.backendStore.brands.map(fromBrand),
    ];
    const byKey = new Map<string, Channel>();
    for (const channel of listed) {
      if (!byKey.has(channel.key)) byKey.set(channel.key, channel);
      else this.reportCollision(channel);
    }
    return [...byKey.values()];
  }

  async channel(key: string): Promise<Channel | undefined> {
    return (await this.channels()).find((channel) => channel.key === key);
  }

  /** The channel, or SHOP_NOT_FOUND. */
  async require(key: string): Promise<Channel> {
    const channel = await this.channel(key);
    if (!channel) {
      throw new DomainException(ErrorCode.SHOP_NOT_FOUND, ErrorMessage.shopNotFound(key));
    }
    return channel;
  }

  /**
   * Reads the stored cookie now, so a job that rebuilds its request per attempt uses a fresh one.
   * Throws COOKIES_FILE_UNREADABLE when the cookie file cannot be read: that is not a missing cookie.
   */
  async toResolveRequest(channel: Channel): Promise<ResolveRequest> {
    const request: ResolveRequest = {
      key: channel.key,
      platform: channel.platform,
      username: channel.username,
      userId: channel.userId,
      brandId: channel.brandId,
    };
    if (channel.source === ShopSource.MANUAL && channel.platform === Platform.SHOPEE) {
      const cookie =
        channel.userId === undefined
          ? undefined
          : (await this.shopCookies.load())[String(channel.userId)];
      if (typeof cookie === 'string') request.cookie = cookie;
    }
    return request;
  }

  private reportCollision({ key, source }: Channel): void {
    if (this.reportedCollisions.has(key)) return;
    this.reportedCollisions.add(key);
    this.logger.warn(`Channel key ${key} is listed twice (${source}); the first one is kept`);
  }
}
