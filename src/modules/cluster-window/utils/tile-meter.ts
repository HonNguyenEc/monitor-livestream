import {
  TILE_METER_DECAY_DB,
  TILE_METER_DECAY_MS,
  TILE_METER_MAX_DB,
  TILE_METER_MIN_DB,
  TILE_METER_PEAK_HOLD_MS,
} from '../constants/tile-meter.constants';

export interface TileMeter {
  levelDb: number;
  holdDb: number;
  heldMs: number;
}

export const EMPTY_TILE_METER: TileMeter = {
  levelDb: TILE_METER_MIN_DB,
  holdDb: TILE_METER_MIN_DB,
  heldMs: 0,
};

const PERCENT = 100;
const PERCENT_STEPS = 10;
const DECAY_DB_PER_MS = TILE_METER_DECAY_DB / TILE_METER_DECAY_MS;

const clampDb = (db: number): number =>
  Math.min(Math.max(db, TILE_METER_MIN_DB), TILE_METER_MAX_DB);

/** Height of `db` on the meter, in percent to one decimal. */
export function meterPercent(db: number): number {
  const share = (clampDb(db) - TILE_METER_MIN_DB) / (TILE_METER_MAX_DB - TILE_METER_MIN_DB);
  return Math.round(share * PERCENT * PERCENT_STEPS) / PERCENT_STEPS;
}

/**
 * The admin wall meter: the level rises at once and falls at the decay rate; the peak line holds
 * the highest peak for a while, then falls at the same rate until a louder peak comes.
 */
export function stepTileMeter(meter: TileMeter, peakDb: number, dtMs: number): TileMeter {
  const peak = clampDb(peakDb);
  const fallen = (db: number): number => Math.max(peak, db - DECAY_DB_PER_MS * dtMs);
  const levelDb = fallen(meter.levelDb);
  if (peak >= meter.holdDb) return { levelDb, holdDb: peak, heldMs: 0 };
  const heldMs = meter.heldMs + dtMs;
  if (heldMs <= TILE_METER_PEAK_HOLD_MS) return { levelDb, holdDb: meter.holdDb, heldMs };
  return { levelDb, holdDb: fallen(meter.holdDb), heldMs };
}
