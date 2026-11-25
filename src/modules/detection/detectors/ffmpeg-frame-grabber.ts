import { stat } from 'node:fs/promises';

import { Injectable, Logger } from '@nestjs/common';

import { replaceFileWith } from '../../../common/fs/replace-file-with';
import { fsErrorSummary } from '../../../common/fs/fs-error';
import { ExternalTool } from '../../../common/process/external-tool';
import { RunResult, runHidden } from '../../../common/process/hidden-process';
import { PROCESS_SUCCESS_EXIT_CODE } from '../../../common/process/process.constants';
import { safeError } from '../../../common/utils/safe-error';
import { ToolLocator } from '../../processes';
import type { AudioReading } from '../utils/audio-level';
import { parseVolumedetect, withoutVolumedetect } from '../utils/volumedetect-parser';
import {
  FFMPEG_GRAB_TIMEOUT_MS,
  FFMPEG_LOG_CONTEXT,
  STDERR_LOG_CHARS,
  ffmpegFrameArgs,
} from './ffmpeg.constants';

export enum GrabOutcome {
  FRAME = 'frame',
  NO_FRAME = 'no_frame',
  TOOL_MISSING = 'tool_missing',
}

/** Grabs one frame of a stream with FFmpeg into a file, so a reader never sees half a JPEG. */
@Injectable()
export class FfmpegFrameGrabber {
  private readonly logger = new Logger(FFMPEG_LOG_CONTEXT);

  constructor(private readonly tools: ToolLocator) {}

  async available(): Promise<boolean> {
    return (await this.tools.find(ExternalTool.FFMPEG)) !== null;
  }

  /** `onAudio` gets the level of a finished grab; null when its stream has no audio. */
  async grab(
    url: string,
    destination: string,
    signal: AbortSignal,
    onAudio?: (reading: AudioReading | null) => void,
  ): Promise<GrabOutcome> {
    const binary = await this.tools.find(ExternalTool.FFMPEG);
    if (!binary) return GrabOutcome.TOOL_MISSING;
    let broken = false;
    let failedRun: RunResult | undefined;
    try {
      const made = await replaceFileWith(destination, async (temp) => {
        const run = await runHidden(binary, ffmpegFrameArgs(url, temp), {
          timeoutMs: FFMPEG_GRAB_TIMEOUT_MS,
          signal,
        });
        if (signal.aborted) return false;
        if (run.exitCode === PROCESS_SUCCESS_EXIT_CODE) {
          onAudio?.(parseVolumedetect(run.stderr));
          return true;
        }
        failedRun = run;
        broken = run.startError !== undefined;
        if (broken) return false;
        // The frame may be written even when the audio part failed.
        if (
          !(await stat(temp).then(
            ({ size }) => size > 0,
            () => false,
          ))
        )
          return false;
        onAudio?.(null);
        return true;
      });
      if (failedRun && (broken || !made)) this.logFailure(failedRun, broken);
      if (broken) return GrabOutcome.TOOL_MISSING;
      return made ? GrabOutcome.FRAME : GrabOutcome.NO_FRAME;
    } catch (error) {
      this.logger.warn(`No frame: ${fsErrorSummary(error)}`);
      return GrabOutcome.NO_FRAME;
    }
  }

  /** A broken binary is a warning; a stream that ffmpeg could not read is routine, and its reason is only for the log. */
  private logFailure(run: RunResult, broken: boolean): void {
    const text = `ffmpeg ${broken ? 'could not run' : 'got no frame'}: exit ${run.exitCode}, timed out ${run.timedOut}, ${safeError(withoutVolumedetect(run.stderr)).slice(-STDERR_LOG_CHARS)}`;
    if (broken) this.logger.warn(text);
    else this.logger.log(text);
  }
}
