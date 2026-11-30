import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { ACCESS_TOKEN } from './constants/auth.constants';
import { PairController } from './controllers/pair.controller';
import { AccessTokenGuard } from './guards/access-token.guard';
import { AccessTokenRepository } from './repositories/access-token.repository';
import { PairPageService } from './services/pair-page.service';

@Module({
  controllers: [PairController],
  providers: [
    AccessTokenRepository,
    {
      provide: ACCESS_TOKEN,
      useFactory: (repository: AccessTokenRepository) => repository.loadOrCreate(),
      inject: [AccessTokenRepository],
    },
    { provide: APP_GUARD, useClass: AccessTokenGuard },
    PairPageService,
  ],
})
export class AuthModule {}
