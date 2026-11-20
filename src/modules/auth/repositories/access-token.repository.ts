import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { fsErrorSummary } from '../../../common/fs/fs-error';
import { readJsonFile, writeJsonFileAtomic } from '../../../common/fs/json-file';
import { isPlainObject } from '../../../common/utils/is-plain-object';
import { DATA_DIR } from '../../../config/data-dir.module';
import {
  ACCESS_TOKEN_BYTES,
  ACCESS_TOKEN_FILE,
  ACCESS_TOKEN_FILE_INDENT,
  ACCESS_TOKEN_PATTERN,
} from '../constants/auth.constants';

@Injectable()
export class AccessTokenRepository {
  private readonly logger = new Logger(AccessTokenRepository.name);
  private readonly path: string;

  constructor(@Inject(DATA_DIR) dataDir: string) {
    this.path = join(dataDir, ACCESS_TOKEN_FILE);
  }

  /** The stored token, or a new one saved in place of a missing or invalid file; never throws, so a bad file cannot stop the service. */
  async loadOrCreate(): Promise<string> {
    let stored: unknown;
    try {
      stored = await readJsonFile(this.path);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        // A locked file may still hold the token admins paired with; replacing it would unpair them for good.
        this.logger.warn(
          `Cannot read ${ACCESS_TOKEN_FILE}: ${fsErrorSummary(error)}; using a token for this run only`,
        );
        return newToken();
      }
    }
    if (isPlainObject(stored) && isValidToken(stored.token)) {
      return stored.token;
    }
    const token = newToken();
    try {
      await writeJsonFileAtomic(this.path, { token }, ACCESS_TOKEN_FILE_INDENT);
      this.logger.log(`Created a new access token in ${ACCESS_TOKEN_FILE}`);
    } catch (error) {
      this.logger.warn(
        `Cannot write ${ACCESS_TOKEN_FILE}: ${fsErrorSummary(error)}; using a token for this run only`,
      );
    }
    return token;
  }
}

function newToken(): string {
  return randomBytes(ACCESS_TOKEN_BYTES).toString('base64url');
}

function isValidToken(value: unknown): value is string {
  return typeof value === 'string' && ACCESS_TOKEN_PATTERN.test(value);
}
