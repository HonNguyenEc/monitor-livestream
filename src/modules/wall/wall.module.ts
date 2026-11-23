import { Module } from '@nestjs/common';

import { CartModule } from '../cart';
import { DetectionModule } from '../detection';
import { LayoutModule } from '../layout';
import { ShopsModule } from '../shops';
import { WallController } from './controllers/wall.controller';
import { WallService } from './services/wall.service';

@Module({
  imports: [CartModule, ShopsModule, LayoutModule, DetectionModule],
  controllers: [WallController],
  providers: [WallService],
})
export class WallModule {}
