import { LiveStatus } from '../../../common/enums/live-status.enum';
import { Platform } from '../../../common/enums/platform.enum';
import {
  FAILED_RESOLVE_DELAY_MS,
  NO_SIGNAL_DELAY_MS,
  OFFLINE_DELAYS_MS,
} from '../constants/detection.constants';
import { Observation } from './verdict-reducer';

/** The delay of the first offline miss; also the longest slice an offline wait is slept in. */
export const baseOfflineDelay = (platform: Platform): number => OFFLINE_DELAYS_MS[platform][0];

/** Wait before the next attempt, by what this one found (the table in the contract); the raw observation counts, not the verdict the grace rule reports. `offlineMisses` is the offline misses in a row before this one. */
export function delayAfter(
  platform: Platform,
  observation: Observation,
  offlineMisses = 0,
): number {
  if (observation.status === LiveStatus.NO_SIGNAL) return NO_SIGNAL_DELAY_MS;
  if (observation.status === LiveStatus.OFFLINE) {
    const steps = OFFLINE_DELAYS_MS[platform];
    return steps[Math.min(offlineMisses, steps.length - 1)];
  }
  return FAILED_RESOLVE_DELAY_MS[platform];
}
