import { LiveKind } from '../enums/live-kind.enum';
import { LIVE_KIND_TITLE_RULES } from './live-kind.rules';

/** `live_kind_by` of a live our schedule says is on air. */
export const LIVE_KIND_BY_SCHEDULE = 'schedule';
/** `live_kind_by` of a live whose title matched no AI rule. */
export const LIVE_KIND_BY_TITLE = 'title';
export const LIVE_TITLE_MAX_CHARS = 200;

export interface LiveKindVerdict {
  kind: LiveKind | null;
  /** What decided it: `schedule`, the id of the title rule, or `title` when no rule matched. */
  by: string | null;
}

const NO_VERDICT: LiveKindVerdict = { kind: null, by: null };

/** A platform title as the API shows it: one line, bounded; null when there is none. */
export function liveTitle(value: unknown): string | null {
  const title = normalizeTitle(value);
  return title ? title.slice(0, LIVE_TITLE_MAX_CHARS) : null;
}

function normalizeTitle(value: unknown): string | null {
  return typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : null;
}

/** The id of the AI title rule the title matches, or null. */
export function classifyTitle(title: string): string | null {
  const text = normalizeTitle(title);
  if (!text) return null;
  return LIVE_KIND_TITLE_RULES.find(({ pattern }) => pattern.test(text))?.id ?? null;
}

/** The schedule wins: every live our backend schedules is an AI live, whatever its title says. */
export function liveKind(scheduled: boolean, title: string | null): LiveKindVerdict {
  if (scheduled) return { kind: LiveKind.AI, by: LIVE_KIND_BY_SCHEDULE };
  if (!title) return NO_VERDICT;
  const rule = classifyTitle(title);
  return rule ? { kind: LiveKind.AI, by: rule } : { kind: LiveKind.HUMAN, by: LIVE_KIND_BY_TITLE };
}
