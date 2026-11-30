import { Injectable } from '@nestjs/common';

import { abortableSleep } from '../../../common/concurrency/abortable-sleep';
import { Detector } from '../../../common/enums/detector.enum';
import { PLAYING_CHECK_MS } from '../constants/detection.constants';
import { LayoutSettingsStore } from '../../settings';
import { AudioReading, thresholdsOf } from '../utils/audio-level';
import { NEW_FFMPEG_AUDIO, reduceFfmpegAudio } from '../utils/ffmpeg-audio-reducer';
import { FfmpegFrameGrabber, GrabOutcome } from './ffmpeg-frame-grabber';
import { DetectorEnd, DetectorRun, FrameDetector } from './frame-detector.interface';

/** `_probe` of mpv_retry.py: a frame grabbed every 30 s; no player stays connected to the stream. */
@Injectable()
export class FfmpegFrameDetector implements FrameDetector {
  readonly kind = Detector.FFMPEG;

  constructor(
    private readonly grabber: FfmpegFrameGrabber,
    private readonly settings: LayoutSettingsStore,
  ) {}

  available(): Promise<boolean> {
    return this.grabber.available();
  }

  async run({ url, signal, framePath, report }: DetectorRun): Promise<DetectorEnd> {
    report.checking();
    let seen = false;
    let audio = NEW_FFMPEG_AUDIO;
    while (!signal.aborted) {
      const heard: { reading?: AudioReading | null } = {};
      const outcome = await this.grabber.grab(url, framePath, signal, (reading) => {
        heard.reading = reading;
      });
      if (signal.aborted) break;
      if (outcome === GrabOutcome.TOOL_MISSING) return DetectorEnd.TOOL_MISSING;
      if (outcome === GrabOutcome.NO_FRAME)
        return seen ? DetectorEnd.LOST_FRAMES : DetectorEnd.NO_SIGNAL;
      seen = true;
      report.frame();
      if (heard.reading !== undefined) {
        const step = reduceFfmpegAudio(
          audio,
          heard.reading ? { kind: 'sample', reading: heard.reading } : { kind: 'none' },
          thresholdsOf(await this.settings.get()),
          Date.now(),
        );
        audio = step.run;
        report.audio(step.audio);
      }
      if (!(await abortableSleep(PLAYING_CHECK_MS, signal))) break;
    }
    return DetectorEnd.STOPPED;
  }
}
