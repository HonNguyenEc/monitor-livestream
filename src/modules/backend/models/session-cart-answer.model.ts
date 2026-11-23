/** The session_cart answer of livestream-backend. */
export interface SessionCartAnswer {
  isLive: boolean;
  cartCount: number;
  pinnedItemId: string | null;
  pinnedItemName: string | null;
  missingItemIds: string[];
  extraItemIds: string[];
  compared: boolean;
  checkedAt: string | null;
}

/** The backend refused to check this session id (400 or 403): asking again cannot help. */
export const SESSION_NOT_CHECKABLE = Symbol('session-not-checkable');
export type SessionCartResult = SessionCartAnswer | typeof SESSION_NOT_CHECKABLE;
