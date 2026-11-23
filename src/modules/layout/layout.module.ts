import { Module } from '@nestjs/common';

import { BackendModule } from '../backend';
import { ClusterWindowModule } from '../cluster-window';
import { DetectionStateModule } from '../detection-state';
import { DetectionModule } from '../detection';
import { SettingsModule } from '../settings';
import { ShopsModule } from '../shops';
import { LayoutController } from './controllers/layout.controller';
import { LayoutService } from './services/layout.service';
import { WorkAreaProvider } from './services/work-area.provider';

@Module({
  imports: [
    ShopsModule,
    DetectionStateModule,
    SettingsModule,
    DetectionModule,
    ClusterWindowModule,
    BackendModule,
  ],
  controllers: [LayoutController],
  providers: [LayoutService, WorkAreaProvider],
  exports: [LayoutService],
})
export class LayoutModule {}
