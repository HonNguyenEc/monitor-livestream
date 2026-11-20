import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import { AppConfig, appConfig } from '../../../config/app.config';
import {
  ACCESS_TOKEN,
  HTML_CONTENT_TYPE,
  PAIR_COMMON_HEADERS,
  PAIR_NONCE_BYTES,
  PAIR_ORIGIN_REFUSED_TEXT,
  pairPageCsp,
  TEXT_CONTENT_TYPE,
} from '../constants/auth.constants';
import { PairPageResponse } from '../models/pair-page-response.model';
import { pairPageHtml } from '../utils/pair-page-html';

@Injectable()
export class PairPageService {
  constructor(
    @Inject(appConfig.KEY) private readonly config: AppConfig,
    @Inject(ACCESS_TOKEN) private readonly token: string,
  ) {}

  /** The consent page for an allowed admin origin, or a short refusal; `origin` is the raw query value. */
  build(origin: unknown): PairPageResponse {
    if (typeof origin !== 'string' || !this.config.allowedOrigins.includes(origin)) {
      return {
        status: HttpStatus.BAD_REQUEST,
        headers: { ...PAIR_COMMON_HEADERS, 'content-type': TEXT_CONTENT_TYPE },
        body: PAIR_ORIGIN_REFUSED_TEXT,
      };
    }
    const nonce = randomBytes(PAIR_NONCE_BYTES).toString('base64');
    return {
      status: HttpStatus.OK,
      headers: {
        ...PAIR_COMMON_HEADERS,
        'content-type': HTML_CONTENT_TYPE,
        'content-security-policy': pairPageCsp(nonce),
      },
      body: pairPageHtml(origin, this.token, nonce),
    };
  }
}
