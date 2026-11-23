/** One tile as the window draws it; tiles are placed in list order, skipping the ones not visible. */
export interface ClusterTile {
  key: string;
  caption: string;
  live: boolean;
  visible: boolean;
  /** Text of the corner badge; empty hides it. */
  badge: string;
  /** Picks the badge colour. */
  badge_ai: boolean;
}

/** Everything the window shows; sent whole, the window applies geometry only when it changed. */
export interface ClusterView {
  type: 'view';
  show: boolean;
  ontop: boolean;
  /** Width or height 0: maximized. */
  x: number;
  y: number;
  width: number;
  height: number;
  rows: number;
  columns: number;
  gap: number;
  tiles: ClusterTile[];
}

export type ToWindow =
  ClusterView | { type: 'tile'; key: string } | { type: 'remove'; key: string };

export type FromWindow =
  | { type: 'ready' }
  | { type: 'wid'; key: string; wid: number }
  | { type: 'size'; width: number; height: number }
  /** All 0 when maximized. */
  | { type: 'geometry'; x: number; y: number; width: number; height: number }
  | { type: 'error'; message: string };
