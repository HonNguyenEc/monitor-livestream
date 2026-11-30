import { EMPTY_TILE_METER, meterPercent, stepTileMeter } from './tile-meter';

describe('meterPercent', () => {
  it.each([
    [-60, 0],
    [-120, 0],
    [-20, 66.7],
    [-9, 85],
    [0, 100],
    [6, 100],
  ])('%s dB is %s%%', (db, percent) => {
    expect(meterPercent(db)).toBe(percent);
  });
});

describe('stepTileMeter', () => {
  it('rises at once to a louder peak and holds it', () => {
    expect(stepTileMeter(EMPTY_TILE_METER, -6, 100)).toEqual({
      levelDb: -6,
      holdDb: -6,
      heldMs: 0,
    });
  });

  it('falls 20 dB per 1.7 s while the peak line holds for 1.5 s', () => {
    const loud = stepTileMeter(EMPTY_TILE_METER, 0, 100);
    const after = stepTileMeter(loud, -60, 850);

    expect(after.levelDb).toBeCloseTo(-10);
    expect(after.holdDb).toBe(0);
    expect(stepTileMeter(after, -60, 650).holdDb).toBe(0);
  });

  it('lets the peak line fall once the hold is over, never under the new peak', () => {
    let meter = stepTileMeter(EMPTY_TILE_METER, 0, 100);
    meter = stepTileMeter(meter, -30, 1_500);
    meter = stepTileMeter(meter, -30, 850);

    expect(meter.holdDb).toBeCloseTo(-10);
    expect(stepTileMeter(meter, -30, 10_000)).toMatchObject({ levelDb: -30, holdDb: -30 });
  });

  it('clamps a peak outside the scale', () => {
    expect(stepTileMeter(EMPTY_TILE_METER, -120, 100)).toMatchObject({ levelDb: -60, holdDb: -60 });
    expect(stepTileMeter(EMPTY_TILE_METER, 3, 100)).toMatchObject({ levelDb: 0, holdDb: 0 });
  });
});
