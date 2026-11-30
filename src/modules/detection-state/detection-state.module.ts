import { Module } from '@nestjs/common';

import { DetectionStateStore } from './services/detection-state.store';

/** Leaf module: shops, layout, wall and detection all depend on it, it depends on none of them. */
@Module({
  providers: [DetectionStateStore],
  exports: [DetectionStateStore],
})
export class DetectionStateModule {}
