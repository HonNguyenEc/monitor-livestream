import { LiveKind } from '../../../common/enums/live-kind.enum';
import { CLUSTER_WINDOW_SOURCE } from './cluster-window.source';

/** How often the window is told the current tiles, live states and settings (only what changed is sent). */
export const CLUSTER_WINDOW_SYNC_MS = 1_000;
/** Add-Type compiles the window on every start; a cold machine needs a few seconds. */
export const CLUSTER_WINDOW_READY_TIMEOUT_MS = 20_000;
export const CLUSTER_WINDOW_WID_TIMEOUT_MS = 5_000;

/** Grid size until the window reports its client area: the size of a maximized window on a 1080p screen. */
export const FALLBACK_CLIENT_SIZE = { width: 1920, height: 1080 };

// The Python cluster window's caption texts.
/** Corner badge of a tile whose live kind is known. */
export const LIVE_KIND_BADGE: Record<LiveKind, string> = {
  [LiveKind.AI]: 'AI',
  [LiveKind.HUMAN]: 'Người',
};
export const LIVE_CAPTION_PREFIX = '●  LIVE   ';
export const WAITING_CAPTION_PREFIX = '○  chờ live   ';

const SCRIPT = `Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Web.Extensions -TypeDefinition @'\n${CLUSTER_WINDOW_SOURCE}\n'@\n[ClusterWindow]::Run()`;
// An encoded command needs no script file on disk and no execution policy change.
export const CLUSTER_WINDOW_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-EncodedCommand',
  Buffer.from(SCRIPT, 'utf16le').toString('base64'),
];
