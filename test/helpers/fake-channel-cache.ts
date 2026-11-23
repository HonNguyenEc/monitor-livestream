import { ChannelCache } from '../../src/modules/backend/models/backend-channel.model';
import { ChannelCacheRepository } from '../../src/modules/backend/repositories/channel-cache.repository';

/** An in-memory stand-in for channels.json; `saved` holds every cache written, in order. */
export function fakeChannelCache(initial: ChannelCache | null = null): {
  repository: ChannelCacheRepository;
  saved: ChannelCache[];
} {
  const saved: ChannelCache[] = [];
  const repository = {
    load: () => Promise.resolve(initial),
    save: (cache: ChannelCache) => {
      saved.push(cache);
      return Promise.resolve();
    },
  } as unknown as ChannelCacheRepository;
  return { repository, saved };
}

export const noChannelCache = fakeChannelCache().repository;
