import { AspectRatio } from '../../../common/enums/aspect-ratio.enum';
import { ScreenAreaDto } from '../dtos/screen-area.dto';

/** Width over height of a video of each aspect. */
export const ASPECT_RATIO_VALUES: Readonly<Record<AspectRatio, number>> = {
  [AspectRatio.PORTRAIT]: 9 / 16,
  [AspectRatio.LANDSCAPE]: 16 / 9,
  [AspectRatio.CLASSIC]: 3 / 4,
  [AspectRatio.SQUARE]: 1,
};

/** Px of the channel-name bar above each player in the Python cluster window. */
export const TILE_CAPTION_HEIGHT_PX = 22;

/** What the Python tool answers when it cannot ask Windows. */
export const FALLBACK_WORK_AREA: Readonly<ScreenAreaDto> = Object.freeze({
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
});

export const WORK_AREA_QUERY_TIMEOUT_MS = 20_000;
const SPI_GETWORKAREA = 48;
// Per-monitor DPI aware like the Python tool, so the numbers are physical pixels on a scaled display; system aware where shcore.dll is missing.
const WORK_AREA_SCRIPT = [
  `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class WorkArea{[StructLayout(LayoutKind.Sequential)]public struct Rect{public int Left,Top,Right,Bottom;}[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("shcore.dll")]public static extern int SetProcessDpiAwareness(int value);[DllImport("user32.dll")]public static extern bool SystemParametersInfoW(int action,int param,ref Rect rect,int flags);}'`,
  `try { [void][WorkArea]::SetProcessDpiAwareness(2) } catch { [void][WorkArea]::SetProcessDPIAware() }`,
  `$r = New-Object WorkArea+Rect`,
  `if ([WorkArea]::SystemParametersInfoW(${SPI_GETWORKAREA}, 0, [ref]$r, 0)) { ConvertTo-Json -Compress @{ x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top } }`,
].join('\n');
export const WORK_AREA_QUERY_ARGS = ['-NoProfile', '-NonInteractive', '-Command', WORK_AREA_SCRIPT];
