/** Verdict of the audio level check; the rules are in the contract ("Audio level"). */
export enum AudioState {
  SILENT = 'silent',
  OK = 'ok',
  CLIPPING = 'clipping',
  UNKNOWN = 'unknown',
}
