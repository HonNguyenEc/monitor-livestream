import { Module } from '@nestjs/common';

import { BackendModule } from '../backend';
import { CartModule } from '../cart';
import { ShopeeModule } from '../shopee';
import { DetectionStateModule } from '../detection-state';
import { SellerAccountController } from './controllers/seller-account.controller';
import { ShopsController } from './controllers/shops.controller';
import { CookieRepository } from './repositories/cookie.repository';
import { ChannelDirectory } from './services/channel-directory.service';
import { SellerAccountService } from './services/seller-account.service';
import { ShopCookieService } from './services/shop-cookie.service';
import { ShopsService } from './services/shops.service';

@Module({
  imports: [BackendModule, CartModule, DetectionStateModule, ShopeeModule],
  controllers: [ShopsController, SellerAccountController],
  providers: [
    ShopsService,
    ChannelDirectory,
    SellerAccountService,
    ShopCookieService,
    CookieRepository,
  ],
  exports: [ChannelDirectory],
})
export class ShopsModule {}
