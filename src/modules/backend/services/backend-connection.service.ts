import { Injectable } from '@nestjs/common';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ErrorMessage } from '../../../common/constants/error-messages.constants';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { maskEmail, maskUrl } from '../../../common/utils/mask';
import { AuthenticatedBackendTransport } from '../clients/authenticated-backend.transport';
import { BackendSessionDto } from '../dtos/backend-session.dto';
import { BackendStatusDto } from '../dtos/backend-status.dto';
import { BackendSessionService } from './backend-session.service';
import { BackendSyncService } from './backend-sync.service';
import { BackendSyncStore } from './backend-sync-store.service';

@Injectable()
export class BackendConnectionService {
  constructor(
    private readonly session: BackendSessionService,
    private readonly transport: AuthenticatedBackendTransport,
    private readonly sync: BackendSyncService,
    private readonly store: BackendSyncStore,
  ) {}

  status(): BackendStatusDto {
    const user = this.transport.user;
    const { syncedAt, error, brands, schedules } = this.store.status;
    return {
      connected: this.transport.connected,
      backend: maskUrl(this.session.backendUrl),
      email: maskEmail(user?.email ?? ''),
      name: user?.name ?? '',
      role: user?.role ?? '',
      synced_at: syncedAt,
      error,
      brands,
      schedules,
      api_calls_5m: this.transport.recentCallCount(),
    };
  }

  async putSession(body: BackendSessionDto): Promise<BackendStatusDto> {
    if (await this.session.connect(body)) {
      // Another account must not show the lists of the previous one.
      await this.store.adoptOwner(this.transport.userId);
      this.sync.reset();
      await this.sync.syncNow();
    }
    return this.status();
  }

  async deleteSession(): Promise<BackendStatusDto> {
    await this.session.disconnect();
    this.sync.reset();
    return this.status();
  }

  async syncNow(): Promise<BackendStatusDto> {
    if (!this.transport.connected) {
      throw new DomainException(ErrorCode.BACKEND_NOT_CONNECTED, ErrorMessage.backendNotConnected);
    }
    await this.sync.syncNow();
    return this.status();
  }
}
