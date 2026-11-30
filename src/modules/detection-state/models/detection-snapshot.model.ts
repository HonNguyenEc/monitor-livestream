import { JobState } from '../../../common/enums/job-state.enum';
import { LiveStatus } from '../../../common/enums/live-status.enum';
import { ReasonCode } from '../../../common/enums/reason-code.enum';
import type { AudioDto } from '../../shops/dtos/audio.dto';

/** What detection knows about one channel right now. */
export interface DetectionSnapshot {
  status: LiveStatus;
  jobState: JobState;
  attempts: number;
  reasonCode: ReasonCode | null;
  checkedAt: string | null;
  liveSince: string | null;
  /** When the job's wait ends, while it is `waiting`; null otherwise. */
  nextCheckAt: string | null;
  /** Latest captured frame on disk; null until one exists. */
  framePath: string | null;
  /** When that frame was written (ms); versions the frame URL. */
  frameAtMs: number | null;
  /** Title of the live the job last resolved; null until one is known. */
  title: string | null;
  /** Latest sound level of the live; memory only, null until measured. */
  audio: AudioDto | null;
}

/** A channel without a job: not checked, stopped. */
export const IDLE_DETECTION: Readonly<DetectionSnapshot> = Object.freeze({
  status: LiveStatus.NOT_CHECKED,
  jobState: JobState.STOPPED,
  attempts: 0,
  reasonCode: null,
  checkedAt: null,
  liveSince: null,
  nextCheckAt: null,
  framePath: null,
  frameAtMs: null,
  title: null,
  audio: null,
});

/** A job that is running, including its wait between two attempts (`retrying`, `waiting`); the only ones that hold a wall tile. */
export const RUNNING_JOB_STATES: readonly JobState[] = [
  JobState.RETRYING,
  JobState.WAITING,
  JobState.CHECKING_IMAGE,
  JobState.PLAYING,
];

export const isJobRunning = (snapshot: Pick<DetectionSnapshot, 'jobState'>): boolean =>
  RUNNING_JOB_STATES.includes(snapshot.jobState);

/** The audio a channel shows: only while its job runs and sees the live. */
export const liveAudio = (snapshot: DetectionSnapshot): AudioDto | null =>
  isJobRunning(snapshot) && snapshot.status === LiveStatus.LIVE ? snapshot.audio : null;
