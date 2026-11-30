import { Injectable } from '@nestjs/common';

import { ShopSource } from '../../../common/enums/shop-source.enum';
import { LiveKindVerdict } from '../../../common/live-kind/live-kind';
import { BackendSyncStore } from '../../backend';
import { CartPoller } from '../../cart';
import { DetectionStateStore } from '../../detection-state';
import { ShopDetailDto } from '../dtos/shop-detail.dto';
import { ShopListResponseDto } from '../dtos/shop-list-response.dto';
import { Channel } from '../models/channel.model';
import { backendDetailParts } from '../utils/backend-shops';
import { toShopDetail, toShopRow } from '../utils/shop-view';
import { ChannelDirectory } from './channel-directory.service';
import { ShopCookieService } from './shop-cookie.service';

@Injectable()
export class ShopsService {
  constructor(
    private readonly directory: ChannelDirectory,
    private readonly shopCookies: ShopCookieService,
    private readonly backendStore: BackendSyncStore,
    private readonly detectionStore: DetectionStateStore,
    private readonly cart: CartPoller,
  ) {}

  async list(): Promise<ShopListResponseDto> {
    const [channels, cookies] = await Promise.all([
      this.directory.channels(),
      this.shopCookies.peek(),
    ]);
    return {
      items: channels.map((channel) => {
        const detection = this.detectionStore.get(channel.key);
        const kind = this.liveKind(channel, detection.title);
        return toShopRow(channel, cookies, detection, kind, this.cart.get(channel.key));
      }),
    };
  }

  async get(key: string): Promise<ShopDetailDto> {
    const [channel, cookies] = await Promise.all([
      this.directory.require(key),
      this.shopCookies.peek(),
    ]);
    const backend =
      channel.source === ShopSource.BACKEND
        ? backendDetailParts(this.backendStore, channel)
        : undefined;
    const detection = this.detectionStore.get(channel.key);
    return toShopDetail(
      channel,
      cookies,
      detection,
      this.liveKind(channel, detection.title),
      backend,
      this.cart.get(channel.key),
    );
  }

  private liveKind(channel: Channel, title: string | null): LiveKindVerdict {
    return this.backendStore.liveKind(channel.scheduleBrandId, title);
  }
}
