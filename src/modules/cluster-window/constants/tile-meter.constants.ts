/** How often the window gets the tile meters. */
export const TILE_METER_SEND_MS = 100;
/** dBFS of an empty and a full meter, and where its zones start: the admin wall's scale. */
export const TILE_METER_MIN_DB = -60;
export const TILE_METER_MAX_DB = 0;
export const TILE_METER_YELLOW_FROM_DB = -20;
export const TILE_METER_RED_FROM_DB = -9;
/** OBS "Fast" decay: the level falls this many dB per this many ms. */
export const TILE_METER_DECAY_DB = 20;
export const TILE_METER_DECAY_MS = 1_700;
export const TILE_METER_PEAK_HOLD_MS = 1_500;
export const TILE_METER_WIDTH_PX = 6;
export const TILE_METER_PEAK_LINE_PX = 2;
