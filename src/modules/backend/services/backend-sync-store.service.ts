import { Injectable, OnModuleInit } from '@nestjs/common';

import { liveKind, LiveKindVerdict } from '../../../common/live-kind/live-kind';
import { BackendChannel } from '../models/backend-channel.model';
import { BackendBrand } from '../models/backend-brand.model';
import { BackendLoginState } from '../models/backend-login-state.model';
import { BackendSchedule } from '../models/backend-schedule.model';
import { BackendSessionInfo } from '../models/backend-session-info.model';
import { ChannelCacheRepository } from '../repositories/channel-cache.repository';
import { onAirSchedules } from '../utils/on-air-schedules';

export interface BackendSyncStatus {
  syncedAt: string | null;
  error: string | null;
  brands: number;
  schedules: number;
}

const EMPTY_STATUS: BackendSyncStatus = { syncedAt: null, error: null, brands: 0, schedules: 0 };

/**
 * The brands, today's schedules and last session answers synced from livestream-backend, in memory
 * only, plus the channel list, which outlives a login and is cached in channels.json with its owner.
 */
@Injectable()
export class BackendSyncStore implements OnModuleInit {
  private brandList: BackendBrand[] = [];
  private schedulesByBrand = new Map<string, BackendSchedule[]>();
  private sessions = new Map<string, BackendSessionInfo>();
  private syncStatus: BackendSyncStatus = EMPTY_STATUS;
  private syncedEpoch: number | null = null;
  private channelList: BackendChannel[] = [];
  private channelOwner: number | null = null;
  private settled = true;

  constructor(
    private readonly session: BackendLoginState,
    private readonly channelCache: ChannelCacheRepository,
  ) {}

  async onModuleInit(): Promise<void> {
    const cached = await this.channelCache.load();
    if (!cached) return;
    this.channelList = cached.items;
    this.channelOwner = cached.user_id;
  }

  /** The login the lists belong to: an answer fetched under another epoch is stale. */
  get epoch(): number {
    return this.session.epoch;
  }

  /** False from a new login until its first sync lands: the lists are empty or still the previous login's. */
  get listsCurrent(): boolean {
    return !this.session.connected || this.syncedEpoch === this.session.epoch;
  }

  /** Empty without a login, so a login that ended by itself never leaves rows behind. */
  get brands(): readonly BackendBrand[] {
    return this.session.connected ? this.brandList : [];
  }

  /** Without a login only the error is kept: why the login ended. */
  get status(): BackendSyncStatus {
    return this.session.connected
      ? this.syncStatus
      : { ...EMPTY_STATUS, error: this.syncStatus.error };
  }

  /** Manual and brand TikTok channels. Kept across a forget or an ended login: only another account's push or a newer sync replaces them. */
  get channels(): readonly BackendChannel[] {
    return this.channelList;
  }

  /** False from the clear of another account's list until a sync lands: an empty list then means nothing synced yet, not that every channel is gone. */
  get channelsSettled(): boolean {
    return this.settled;
  }

  schedulesOf(brandId: string): readonly BackendSchedule[] {
    return this.session.connected ? (this.schedulesByBrand.get(brandId) ?? []) : [];
  }

  sessionOf(brandId: string): BackendSessionInfo | null {
    return this.session.connected ? (this.sessions.get(brandId) ?? null) : null;
  }

  onAirSchedules(brandId: string, nowMs = Date.now()): BackendSchedule[] {
    return onAirSchedules(this.schedulesOf(brandId), nowMs);
  }

  /** The on-air schedule whose session was last found live, else the most likely one. */
  onAirSchedule(brandId: string, nowMs = Date.now()): BackendSchedule | null {
    const rows = this.onAirSchedules(brandId, nowMs);
    const liveId = this.sessionOf(brandId)?.scheduleId;
    return rows.find((row) => row.scheduleId === liveId) ?? rows[0] ?? null;
  }

  /** AI or human for a live with this title; `brandId` is the backend brand of the channel, if it is one. */
  liveKind(brandId: string | undefined, title: string | null): LiveKindVerdict {
    return liveKind(brandId !== undefined && this.onAirSchedule(brandId) !== null, title);
  }

  setBrands(brands: BackendBrand[]): void {
    this.brandList = brands;
    this.refreshCounts();
  }

  /** Replaces the list with a successful read; the returned promise ends once it is cached with the user id that read it. */
  setChannels(channels: BackendChannel[], owner: number | null): Promise<void> {
    this.channelList = channels;
    this.channelOwner = owner;
    this.settled = true;
    return this.persistChannels();
  }

  /** A session of another account must not show, nor keep watching from, the previous account's list. */
  adoptOwner(userId: number | null): Promise<void> {
    if (this.channelOwner === userId) return Promise.resolve();
    this.channelList = [];
    this.channelOwner = userId;
    this.settled = false;
    return this.persistChannels();
  }

  setBoard(schedules: Map<string, BackendSchedule[]>): void {
    this.schedulesByBrand = schedules;
    this.refreshCounts();
  }

  setSession(brandId: string, info: BackendSessionInfo): void {
    this.sessions.set(brandId, info);
  }

  markSynced(at: string): void {
    this.syncStatus = { ...this.syncStatus, syncedAt: at, error: null };
    this.syncedEpoch = this.session.epoch;
  }

  /** The last good lists stay; only the reason is reported. */
  setError(error: string): void {
    this.syncStatus = { ...this.syncStatus, error };
  }

  clear(): void {
    this.brandList = [];
    this.schedulesByBrand = new Map();
    this.sessions = new Map();
    this.syncStatus = EMPTY_STATUS;
  }

  private persistChannels(): Promise<void> {
    if (this.channelOwner === null) return Promise.resolve();
    return this.channelCache.save({ user_id: this.channelOwner, items: this.channelList });
  }

  private refreshCounts(): void {
    let schedules = 0;
    for (const rows of this.schedulesByBrand.values()) schedules += rows.length;
    this.syncStatus = { ...this.syncStatus, brands: this.brandList.length, schedules };
  }
}
