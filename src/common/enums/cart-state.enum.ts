/** Verdict of the live cart check; the rules are in the contract ("Live cart"). */
export enum CartState {
  OK = 'ok',
  EMPTY = 'empty',
  MISSING_ITEMS = 'missing_items',
  UNKNOWN = 'unknown',
}
