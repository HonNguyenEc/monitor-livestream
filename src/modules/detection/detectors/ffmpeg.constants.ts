import { MS_PER_SECOND } from '../../../common/constants/time.constants';

/** ffmpeg's -rw_timeout is in microseconds. */
const RW_TIMEOUT_US = 10 * MS_PER_SECOND * MS_PER_SECOND;

/** Length of the sound window of one grab. */
const AUDIO_SAMPLE_SECONDS = 3;

export const FFMPEG_LOG_CONTEXT = 'FfmpegFrameGrabber';

/** One frame of `url` into `output` (as media.grab_frame of the Python tool), and the level of its first seconds of sound. No `-vn` on the audio output: a stream without audio would leave it with no stream and lose the frame. */
export const ffmpegFrameArgs = (url: string, output: string): string[] => [
  '-hide_banner',
  '-loglevel',
  'info',
  '-nostats',
  '-y',
  '-rw_timeout',
  String(RW_TIMEOUT_US),
  '-i',
  url,
  '-map',
  '0:v',
  '-frames:v',
  '1',
  output,
  '-map',
  '0:a?',
  '-af',
  'volumedetect',
  '-t',
  String(AUDIO_SAMPLE_SECONDS),
  '-f',
  'null',
  '-',
];

/** How much of ffmpeg's error text goes to the log. */
export const STDERR_LOG_CHARS = 300;
