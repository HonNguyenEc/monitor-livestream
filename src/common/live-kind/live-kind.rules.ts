export interface LiveKindTitleRule {
  /** Reported as `live_kind_by`; never rename one that is in use. */
  id: string;
  /** The title format in words, for review. */
  description: string;
  pattern: RegExp;
  /** Titles this rule must match; the spec runs every one. */
  examples: readonly string[];
}

/**
 * Title formats of an AI live. A new format is one entry here with at least one example; the spec
 * fails when an example does not match its rule or a human title below matches any rule.
 */
export const LIVE_KIND_TITLE_RULES: readonly LiveKindTitleRule[] = [
  {
    id: 'ai-livestream-prefix',
    description: 'Starts with "AI Livestream", e.g. "AI Livestream - {brand} - {date}"',
    pattern: /^AI Livestream(?![\p{L}\p{N}])/iu,
    examples: ['AI Livestream - Lix - 23.11', 'ai livestream - POSY - 1.12', 'AI Livestream'],
  },
  {
    id: 'brand-live-date-ai',
    description: '"{brand} LIVE_{date}_AI" with the date as day.month',
    pattern: /^.+ LIVE_\d{1,2}\.\d{1,2}_AI$/i,
    examples: ['POSY LIVE_23.11_AI', 'Lix live_1.2_ai'],
  },
];

/** Titles of human lives, near misses included; none may match a rule. */
export const HUMAN_TITLE_EXAMPLES: readonly string[] = [
  'Lix Livestream 23.11',
  'POSY LIVE_23.11',
  'POSY LIVE_23.11_AIR',
  'THAI LIVE',
  'Sale cuối tuần - AI',
  'AI Livestreaming tips',
  'Livestream AI Livestream - Lix',
];
