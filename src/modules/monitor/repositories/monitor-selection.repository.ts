import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { AsyncLock } from '../../../common/concurrency/async-lock';
import { Platform } from '../../../common/enums/platform.enum';
import { fsErrorSummary } from '../../../common/fs/fs-error';
import { readJsonObject, retryWhileBusy, writeJsonFileAtomic } from '../../../common/fs/json-file';
import { DATA_DIR } from '../../../config/data-dir.module';
import { MONITOR_FILE, MONITOR_FILE_INDENT } from '../constants/monitor.constants';
import { MonitorSelection } from '../models/monitor-selection.model';

const isPlatform = (value: unknown): value is Platform =>
  Object.values(Platform).includes(value as Platform);

/** The monitor selection kept across restarts; the file exists only while a monitor runs. */
@Injectable()
export class MonitorSelectionRepository {
  private readonly logger = new Logger(MonitorSelectionRepository.name);
  private readonly path: string;
  // Writes run in call order, so a slower save cannot recreate a file a later removal deleted.
  private readonly lock = new AsyncLock();

  constructor(@Inject(DATA_DIR) dataDir: string) {
    this.path = join(dataDir, MONITOR_FILE);
  }

  /** Null when there is none, or when the file is unreadable or invalid (warned once, file left as it is). */
  async load(): Promise<MonitorSelection | null> {
    try {
      const parsed = await readJsonObject(this.path);
      if (!parsed) return null;
      const { platforms, keys } = parsed;
      if (!Array.isArray(platforms) || !(keys === null || Array.isArray(keys))) {
        throw new TypeError(`${MONITOR_FILE} holds no monitor selection`);
      }
      const known = [...new Set(platforms.filter(isPlatform))];
      const kept = keys && new Set(keys.filter((key) => typeof key === 'string' && key !== ''));
      if (known.length === 0) throw new TypeError(`${MONITOR_FILE} names no known platform`);
      if (known.length < platforms.length || (keys && kept && kept.size < keys.length)) {
        this.logger.warn(`${MONITOR_FILE} held unknown or invalid entries; they were ignored`);
      }
      return { platforms: known, keys: kept };
    } catch (error) {
      this.logger.warn(`Cannot restore the monitor from ${MONITOR_FILE}: ${fsErrorSummary(error)}`);
      return null;
    }
  }

  /** Resolves once every save requested so far has finished. */
  flush(): Promise<void> {
    return this.lock.run(() => Promise.resolve());
  }

  /** Saves the selection, or deletes the file for null; a failure is only logged, the monitor runs on from memory. */
  async store(selection: MonitorSelection | null): Promise<void> {
    const value = selection && {
      platforms: selection.platforms,
      keys: selection.keys && [...selection.keys],
    };
    await this.lock
      .run(() =>
        value
          ? writeJsonFileAtomic(this.path, value, MONITOR_FILE_INDENT)
          : retryWhileBusy(() => rm(this.path, { force: true })),
      )
      .catch((error: unknown) =>
        this.logger.warn(`Cannot update ${MONITOR_FILE}: ${fsErrorSummary(error)}`),
      );
  }
}
