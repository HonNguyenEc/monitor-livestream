import { isPlainObject } from '../../../common/utils/is-plain-object';
import { ScreenAreaDto } from '../dtos/screen-area.dto';

/** The work area the query printed, or null when the text is not one with a positive size. */
export function parseWorkArea(output: string): ScreenAreaDto | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const { x, y, width, height } = parsed;
  const sides = [x, y, width, height];
  if (!sides.every(Number.isInteger) || (width as number) <= 0 || (height as number) <= 0) {
    return null;
  }
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}
