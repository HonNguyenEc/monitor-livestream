import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';

import { PAIR_ROUTE } from '../../../common/constants/app.constants';
import { PAIR_ORIGIN_PARAM } from '../constants/auth.constants';
import { PairPageService } from '../services/pair-page.service';

// An HTML page for a person, not part of the JSON API, so it stays out of the OpenAPI document.
@ApiExcludeController()
@Controller(PAIR_ROUTE)
export class PairController {
  constructor(private readonly pairPage: PairPageService) {}

  @Get()
  show(@Query(PAIR_ORIGIN_PARAM) origin: unknown, @Res() reply: FastifyReply): void {
    const page = this.pairPage.build(origin);
    void reply.status(page.status).headers(page.headers).send(page.body);
  }
}
