import { ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { abortableSleep } from '../../../common/concurrency/abortable-sleep';
import { raceAbort } from '../../../common/concurrency/race-abort';
import { settleWithin } from '../../../common/concurrency/settle-within';
import { Detector } from '../../../common/enums/detector.enum';
import { replaceFileWith } from '../../../common/fs/replace-file-with';
import { safeErrorMessage } from '../../../common/utils/safe-error-message';
import { DATA_DIR } from '../../../config/data-dir.module';
import { ClusterWindowService } from '../../cluster-window';
import { mpvConfigDirOf } from '../../../config/runtime-artifacts';
import {
  isMpvExe,
  MPV_IPC_CLIENT_FACTORY,
  MpvIpcClient,
  MpvIpcClientFactory,
  MpvPlayer,
  MpvPlayerProvider,
  mpvLaunchArgs,
  mpvPipePath,
  newLaunchId,
} from '../../players';
import { ChildProcessRegistry } from '../../processes';
import { LayoutSettingsStore } from '../../settings';
import { MPV_AUDIO_POLL_MS, MPV_METER_POLL_MS } from '../constants/audio.constants';
import {
  FIRST_FRAME_POLL_MS,
  IMAGE_CHECK_MS,
  MPV_TITLE_PREFIX,
  PLAYING_CHECK_MS,
  PLAYING_CHECK_RETRIES,
  PLAYING_CHECK_RETRY_MS,
} from '../constants/detection.constants';
import { thresholdsOf } from '../utils/audio-level';
import {
  EMPTY_MPV_AUDIO,
  meterPeakOf,
  pollOf,
  MpvPoll,
  reduceMpvAudio,
} from '../utils/mpv-audio-reducer';
import {
  DetectorEnd,
  DetectorReport,
  DetectorRun,
  FrameDetector,
} from './frame-detector.interface';

/** What one mpv launch lets the watch loop ask: frames shown so far, and a picture of the current one. */
interface Session {
  frames(): Promise<number>;
  /** Like frames(), but null when the IPC request failed: no answer is not a count of 0. */
  framesOrUnknown(): Promise<number | null>;
  snapshot(): Promise<boolean>;
  /** Aborts when the job stops or mpv exits. */
  over: AbortSignal;
  /** Aborts when the job stops. */
  stopped: AbortSignal;
  /** The IPC or file failure since the last good answer, unless the player ending caused it, masked; null when there was none. */
  lastError(): string | null;
}

/**
 * `_wait_for_image` and `_watch_playing` of mpv_retry.py: a player that keeps the stream open,
 * asked over IPC how many frames it has shown. The first frame must come within 20 s; while
 * playing, a count that has not grown since the last 30 s check is a stall. IPC trouble is no
 * error: it counts as no frames in the first-frame window, and while playing the check is retried
 * before it counts as a stall.
 */
@Injectable()
export class MpvFrameDetector implements FrameDetector {
  readonly kind = Detector.MPV;
  private readonly logger = new Logger(MpvFrameDetector.name);

  constructor(
    private readonly player: MpvPlayerProvider,
    private readonly processes: ChildProcessRegistry,
    @Inject(MPV_IPC_CLIENT_FACTORY) private readonly createIpc: MpvIpcClientFactory,
    private readonly settings: LayoutSettingsStore,
    @Inject(DATA_DIR) private readonly dataDir: string,
    private readonly clusterWindow: ClusterWindowService,
  ) {}

  async available(): Promise<boolean> {
    return (await this.player.get()) !== null;
  }

  async run(run: DetectorRun): Promise<DetectorEnd> {
    const mpv = await this.player.get();
    if (!mpv) return DetectorEnd.TOOL_MISSING;
    const { show_mpv: show, enabled } = await this.settings.get();
    const { channel } = run;
    // mpv.net cannot draw into another window (as in Python); a shown mpv.exe draws into its job's tile.
    const wid =
      show && enabled && isMpvExe(mpv.path) ? await this.clusterWindow.videoWid(channel.key) : null;
    return this.launchAndWatch(run, mpv, show, wid);
  }

  private async launchAndWatch(
    run: DetectorRun,
    mpv: MpvPlayer,
    show: boolean,
    wid: number | null,
  ): Promise<DetectorEnd> {
    const { channel, signal } = run;
    const configDir = mpvConfigDirOf(this.dataDir, channel.key);
    await mkdir(configDir, { recursive: true });
    const pipePath = mpvPipePath(newLaunchId(), channel.key);
    const args = mpvLaunchArgs({
      player: mpv,
      configDir,
      pipePath,
      hidden: !show,
      wid: wid ?? undefined,
      title: `${MPV_TITLE_PREFIX}${channel.label}`,
      url: run.url,
    });
    // A job stopped while it looked for the player, read the settings or waited for a tile must not start one.
    if (signal.aborted) return DetectorEnd.STOPPED;
    const child = this.launch(mpv.path, args);
    if (!child) return DetectorEnd.PLAYER_FAILED;
    const ipc = this.createIpc(pipePath);
    const exited = new AbortController();
    child.once('exit', () => exited.abort());
    child.once('error', () => exited.abort());
    const audioStop = new AbortController();
    let audioLoop: Promise<void> = Promise.resolve();
    let meterLoop: Promise<void> = Promise.resolve();
    try {
      const session = this.session(ipc, run.framePath, signal, exited.signal);
      const audioSignal = AbortSignal.any([session.over, audioStop.signal]);
      audioLoop = this.pollAudio(ipc, run.report, audioSignal, channel.key);
      if (wid !== null) meterLoop = this.pollMeter(ipc, audioSignal, channel.key);
      const end = await this.watch(run, session);
      this.explain(channel.key, end, child, session.lastError());
      return end;
    } finally {
      audioStop.abort();
      await Promise.all([audioLoop, meterLoop]);
      ipc.close();
      if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
        await this.processes.kill(child.pid);
      }
    }
  }

  private launch(file: string, args: string[]): ChildProcess | null {
    try {
      const child = this.processes.launch(file, args);
      if (child.pid !== undefined) return child;
    } catch (error) {
      this.logger.warn(`Cannot start mpv: ${safeErrorMessage(error)}`);
    }
    this.player.forget();
    return null;
  }

  private session(
    ipc: MpvIpcClient,
    framePath: string,
    jobSignal: AbortSignal,
    exitSignal: AbortSignal,
  ): Session {
    const over = AbortSignal.any([jobSignal, exitSignal]);
    let ipcError: string | null = null;
    const ask = async <T, O>(question: () => Promise<T>, otherwise: O): Promise<T | O> => {
      try {
        const answer = await raceAbort(question(), over);
        ipcError = null;
        return answer;
      } catch (error) {
        if (!over.aborted) ipcError = safeErrorMessage(error);
        return otherwise;
      }
    };
    const askFrames = async (): Promise<number> => {
      await ipc.connect();
      return ipc.framesShown();
    };
    return {
      over,
      stopped: jobSignal,
      lastError: () => ipcError,
      frames: () => ask(askFrames, 0),
      framesOrUnknown: () => ask(askFrames, null),
      snapshot: () =>
        ask(() => replaceFileWith(framePath, (temp) => ipc.screenshotToFile(temp)), false),
    };
  }

  /** Reads the sound level every 2 s until `signal` aborts; a failed read is skipped and never touches the frame checks. */
  private async pollAudio(
    ipc: MpvIpcClient,
    report: DetectorReport,
    signal: AbortSignal,
    channelKey: string,
  ): Promise<void> {
    let window = EMPTY_MPV_AUDIO;
    let failureLogged = false;
    while (await abortableSleep(MPV_AUDIO_POLL_MS, signal)) {
      try {
        const poll = await this.audioPoll(ipc, signal);
        if (!poll || signal.aborted) continue;
        const step = reduceMpvAudio(
          window,
          poll,
          thresholdsOf(await this.settings.get()),
          Date.now(),
        );
        window = step.window;
        if (step.audio) report.audio(step.audio);
      } catch (error) {
        if (failureLogged) continue;
        failureLogged = true;
        this.logger.warn(`Audio level of ${channelKey} failed: ${safeErrorMessage(error)}`);
      }
    }
  }

  /** Feeds the window tile's level meter until `signal` aborts; a failed read shows no level, and so does the ended player. */
  private async pollMeter(
    ipc: MpvIpcClient,
    signal: AbortSignal,
    channelKey: string,
  ): Promise<void> {
    try {
      while (await abortableSleep(MPV_METER_POLL_MS, signal)) {
        let peakDb: number | null = null;
        try {
          await raceAbort(ipc.connect(), signal);
          peakDb = meterPeakOf(await raceAbort(ipc.meterMetadata(), signal));
        } catch {
          peakDb = null;
        }
        if (!signal.aborted) this.clusterWindow.meter(channelKey, peakDb);
      }
    } finally {
      this.clusterWindow.meter(channelKey, null);
    }
  }

  private async audioPoll(ipc: MpvIpcClient, signal: AbortSignal): Promise<MpvPoll | undefined> {
    try {
      await raceAbort(ipc.connect(), signal);
      return pollOf(await raceAbort(ipc.audioMetadata(), signal));
    } catch {
      return undefined;
    }
  }

  private async watch(
    { report, channel: { key } }: DetectorRun,
    session: Session,
  ): Promise<DetectorEnd> {
    report.checking();
    let last = await this.firstFrames(session);
    if (last === 0) return this.ended(session, DetectorEnd.NO_SIGNAL);
    let saveFailureLogged = false;
    let retryLogged = false;
    for (;;) {
      const saved = await session.snapshot();
      if (!saved && !saveFailureLogged && !session.over.aborted) {
        saveFailureLogged = true;
        this.logger.warn(
          `mpv of ${key} could not save a frame picture: ${session.lastError() ?? 'no answer'}`,
        );
      }
      report.frame(saved);
      if (!(await abortableSleep(PLAYING_CHECK_MS, session.over))) break;
      const now = await this.framesWithRetry(session, (retry) => {
        if (retryLogged) return;
        retryLogged = true;
        this.logger.log(`mpv of ${key}: frame count answered on retry ${retry}`);
      });
      if (now <= last) break;
      last = now;
    }
    return this.ended(session, DetectorEnd.LOST_FRAMES);
  }

  /** The count of a playing check; an unanswered request is asked again, and 0 when it never came or the run ended. */
  private async framesWithRetry(
    session: Session,
    survived: (retry: number) => void,
  ): Promise<number> {
    for (let retry = 0; ; retry++) {
      const now = await session.framesOrUnknown();
      if (now !== null) {
        if (retry > 0) survived(retry);
        return now;
      }
      if (
        retry >= PLAYING_CHECK_RETRIES ||
        !(await abortableSleep(PLAYING_CHECK_RETRY_MS, session.over))
      ) {
        return 0;
      }
    }
  }

  /** Polls once a second for up to 20 s; 0 when no frame came, or the player or the job ended first. */
  private async firstFrames(session: Session): Promise<number> {
    const deadline = Date.now() + IMAGE_CHECK_MS;
    while (Date.now() < deadline && (await abortableSleep(FIRST_FRAME_POLL_MS, session.over))) {
      // A pipe connect (10 s) plus a request (3 s) must not stretch the 20 s first-frame window.
      const frames = await settleWithin(session.frames(), Math.max(0, deadline - Date.now()), 0);
      if (frames > 0) return frames;
    }
    return 0;
  }

  /** Says why a run ended without the stream ending it: the cause is otherwise invisible, since both outcomes carry no reason. */
  private explain(
    key: string,
    end: DetectorEnd,
    child: ChildProcess,
    ipcError: string | null,
  ): void {
    if (end !== DetectorEnd.NO_SIGNAL && end !== DetectorEnd.LOST_FRAMES) return;
    const why =
      child.exitCode !== null
        ? `the player exited with code ${child.exitCode}`
        : (ipcError ?? 'no frame count change');
    const text = `mpv of ${key}: ${end}, ${why}`;
    if (end === DetectorEnd.NO_SIGNAL) this.logger.warn(text);
    else this.logger.log(text);
  }

  /** A stop beats whatever else ended the run. */
  private ended(session: Session, otherwise: DetectorEnd): DetectorEnd {
    return session.stopped.aborted ? DetectorEnd.STOPPED : otherwise;
  }
}
