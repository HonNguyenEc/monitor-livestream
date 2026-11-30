import { Module } from '@nestjs/common';

import { POWERSHELL_EXE } from '../../common/process/process.constants';
import { BackendModule } from '../backend';
import { DetectionStateModule } from '../detection-state';
import { ChildProcessRegistry, ProcessesModule } from '../processes';
import { SettingsModule } from '../settings';
import { CLUSTER_WINDOW_ARGS } from './constants/cluster-window.constants';
import { CLUSTER_WINDOW_LAUNCHER, clusterWindowProcess } from './services/cluster-window.process';
import { ClusterWindowService } from './services/cluster-window.service';

@Module({
  imports: [ProcessesModule, SettingsModule, DetectionStateModule, BackendModule],
  providers: [
    ClusterWindowService,
    {
      provide: CLUSTER_WINDOW_LAUNCHER,
      // Tracked like the players, so a crashed service's window is swept at the next start.
      useFactory: (processes: ChildProcessRegistry) => () =>
        clusterWindowProcess(
          processes.launch(POWERSHELL_EXE, CLUSTER_WINDOW_ARGS, ['pipe', 'pipe', 'ignore']),
        ),
      inject: [ChildProcessRegistry],
    },
  ],
  exports: [ClusterWindowService],
})
export class ClusterWindowModule {}
