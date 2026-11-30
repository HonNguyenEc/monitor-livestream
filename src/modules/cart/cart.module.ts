import { Module } from '@nestjs/common';

import { BackendModule } from '../backend';
import { CartPoller } from './services/cart.poller';

@Module({
  imports: [BackendModule],
  providers: [CartPoller],
  exports: [CartPoller],
})
export class CartModule {}
