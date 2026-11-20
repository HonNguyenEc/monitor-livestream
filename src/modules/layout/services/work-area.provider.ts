import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { runHidden } from '../../../common/process/hidden-process';
import {
  POWERSHELL_EXE,
  PROCESS_SUCCESS_EXIT_CODE,
} from '../../../common/process/process.constants';
import { safeError } from '../../../common/utils/safe-error';
import {
  FALLBACK_WORK_AREA,
  WORK_AREA_QUERY_ARGS,
  WORK_AREA_QUERY_TIMEOUT_MS,
} from '../constants/layout.constants';
import { ScreenAreaDto } from '../dtos/screen-area.dto';
import { parseWorkArea } from '../utils/work-area';

/**
 * The primary screen's work area (the screen minus the taskbar), asked once at start so a read
 * never starts a process; 1920x1080 until the answer comes or when there is none.
 * shortcut: a resolution or taskbar change shows after a service restart; re-ask on a display-change event if operators dock and undock.
 */
@Injectable()
export class WorkAreaProvider implements OnApplicationBootstrap {
  private readonly logger = new Logger(WorkAreaProvider.name);
  private area: ScreenAreaDto = FALLBACK_WORK_AREA;

  onApplicationBootstrap(): void {
    void this.load();
  }

  get(): ScreenAreaDto {
    return this.area;
  }

  private async load(): Promise<void> {
    if (process.platform !== 'win32') return;
    const { exitCode, stdout, stderr, timedOut } = await runHidden(
      POWERSHELL_EXE,
      WORK_AREA_QUERY_ARGS,
      { timeoutMs: WORK_AREA_QUERY_TIMEOUT_MS },
    );
    const area = exitCode === PROCESS_SUCCESS_EXIT_CODE && !timedOut ? parseWorkArea(stdout) : null;
    if (area) {
      this.area = area;
      return;
    }
    this.logger.warn(
      `Cannot read the screen work area (exit ${exitCode}${timedOut ? ', timed out' : ''}${stderr ? `, ${safeError(stderr)}` : ''}); using ${FALLBACK_WORK_AREA.width}x${FALLBACK_WORK_AREA.height}`,
    );
  }
}
