import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { AsyncLock } from '../../../common/concurrency/async-lock';
import { fsErrorSummary } from '../../../common/fs/fs-error';
import { readJsonObject, writeJsonFileAtomic } from '../../../common/fs/json-file';
import { DATA_DIR } from '../../../config/data-dir.module';
import { CHANNELS_FILE, CHANNELS_FILE_INDENT } from '../constants/backend.constants';
import { ChannelCache } from '../models/backend-channel.model';
import { readChannels } from '../utils/backend-answers';

/** channels.json: the last good channel list and its owner, so monitoring can start before the admin hands over a session. */
@Injectable()
export class ChannelCacheRepository {
  private readonly logger = new Logger(ChannelCacheRepository.name);
  private readonly path: string;
  // Writes run in call order, so a slower save cannot overwrite a later one.
  private readonly lock = new AsyncLock();

  constructor(@Inject(DATA_DIR) dataDir: string) {
    this.path = join(dataDir, CHANNELS_FILE);
  }

  /** Null for a missing or unreadable file (warned once, left as it is until the next save). */
  async load(): Promise<ChannelCache | null> {
    try {
      const parsed = await readJsonObject(this.path);
      if (!parsed) return null;
      const { user_id: owner } = parsed;
      if (!Number.isSafeInteger(owner)) throw new TypeError(`${CHANNELS_FILE} has no owner`);
      return { user_id: owner as number, items: readChannels(parsed) };
    } catch (error) {
      this.logger.warn(`Cannot read ${CHANNELS_FILE}: ${fsErrorSummary(error)}`);
      return null;
    }
  }

  /** A failed write is only logged: the list still works from memory. */
  async save(cache: ChannelCache): Promise<void> {
    await this.lock
      .run(() => writeJsonFileAtomic(this.path, cache, CHANNELS_FILE_INDENT))
      .catch((error: unknown) =>
        this.logger.warn(`Cannot update ${CHANNELS_FILE}: ${fsErrorSummary(error)}`),
      );
  }
}
