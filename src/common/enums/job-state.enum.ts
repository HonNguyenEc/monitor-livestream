export enum JobState {
  STOPPED = 'stopped',
  RETRYING = 'retrying',
  WAITING = 'waiting',
  CHECKING_IMAGE = 'checking_image',
  PLAYING = 'playing',
  STOPPING = 'stopping',
  ERROR = 'error',
}
