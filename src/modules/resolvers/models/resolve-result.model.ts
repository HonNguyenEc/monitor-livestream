import { liveTitle } from '../../../common/live-kind/live-kind';
import { MSG_CANCELLED } from '../constants/resolver.constants';
import { ResolveFailureCode } from '../enums/resolve-failure-code.enum';

export interface ResolveSuccess {
  ok: true;
  /** Playable URLs; the TikTok room path lists FLV before HLS, yt-dlp keeps its own order. */
  urls: string[];
  detail: string;
  /** The live's title as the platform gave it; null when the source has none (yt-dlp). */
  title: string | null;
  /** The unmasked backend session id of a backend resolve; absent for every other source. */
  sessionId?: string;
  /** Set when the channel is live but no stream could be had (no usable cookie); `urls` is then empty. It is the failure that stopped the stream. */
  noStream?: ResolveFailure;
}

export interface ResolveFailure {
  ok: false;
  code: ResolveFailureCode;
  /** Text of the form `<code>: <message>`, except what failedRaw builds: the masked yt-dlp text of `ytdlp_failed` (which the TikTok resolver prefixes with why the room API failed) and the backend cache note. */
  detail: string;
}

export type ResolveResult = ResolveSuccess | ResolveFailure;

export function resolved(
  urls: string[],
  detail: string,
  title?: unknown,
  sessionId?: string,
): ResolveSuccess {
  return { ok: true, urls, detail, title: liveTitle(title), ...(sessionId && { sessionId }) };
}

export function failed(code: ResolveFailureCode, message: string): ResolveFailure {
  return { ok: false, code, detail: `${code}: ${message}` };
}

/** A live the lookup found but whose stream needs a cookie that is missing or refused. */
export function liveWithoutStream(
  detail: string,
  title: unknown,
  sessionId: string,
  noStream: ResolveFailure,
): ResolveSuccess {
  return { ...resolved([], detail, title, sessionId), noStream };
}

/** A failure whose detail is used as given; the caller owns masking and any prefix. */
export function failedRaw(code: ResolveFailureCode, detail: string): ResolveFailure {
  return { ok: false, code, detail };
}

/** A resolve the caller aborted; it says nothing about the channel. */
export function cancelled(): ResolveFailure {
  return failed(ResolveFailureCode.CANCELLED, MSG_CANCELLED);
}
