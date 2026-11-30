import { LiveKind } from '../enums/live-kind.enum';
import { classifyTitle, liveKind, liveTitle, LIVE_TITLE_MAX_CHARS } from './live-kind';
import { HUMAN_TITLE_EXAMPLES, LIVE_KIND_TITLE_RULES } from './live-kind.rules';

describe('live kind title rules', () => {
  it('have unique ids and at least one example each', () => {
    const ids = LIVE_KIND_TITLE_RULES.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of LIVE_KIND_TITLE_RULES) expect(rule.examples.length).toBeGreaterThan(0);
  });

  it.each(
    LIVE_KIND_TITLE_RULES.flatMap(({ id, examples }) => examples.map((title) => [title, id])),
  )('reads "%s" as %s', (title, id) => {
    expect(classifyTitle(title)).toBe(id);
  });

  it.each(HUMAN_TITLE_EXAMPLES)('matches no rule for the human title "%s"', (title) => {
    expect(classifyTitle(title)).toBeNull();
  });

  it('ignores extra spaces and the Unicode form of the title', () => {
    expect(classifyTitle('  AI   Livestream -  Lix ')).toBe('ai-livestream-prefix');
    expect(classifyTitle('')).toBeNull();
  });

  it('classifies the full title, not its truncated form', () => {
    const title = `${'x'.repeat(LIVE_TITLE_MAX_CHARS)} POSY LIVE_23.11_AI`;

    expect(classifyTitle(title)).toBe('brand-live-date-ai');
    expect(liveTitle(title)).toHaveLength(LIVE_TITLE_MAX_CHARS);
  });
});

describe('liveKind', () => {
  it.each([
    [true, 'Lix Livestream 23.11', LiveKind.AI, 'schedule'],
    [true, null, LiveKind.AI, 'schedule'],
    [false, 'POSY LIVE_23.11_AI', LiveKind.AI, 'brand-live-date-ai'],
    [false, 'Lix Livestream 23.11', LiveKind.HUMAN, 'title'],
    [false, null, null, null],
  ])('scheduled %s with title %s is %s by %s', (scheduled, title, kind, by) => {
    expect(liveKind(scheduled, title)).toEqual({ kind, by });
  });
});

describe('liveTitle', () => {
  it('keeps one bounded line, or null without text', () => {
    expect(liveTitle(' a \n b ')).toBe('a b');
    expect(liveTitle('x'.repeat(LIVE_TITLE_MAX_CHARS + 5))).toHaveLength(LIVE_TITLE_MAX_CHARS);
    expect(liveTitle('   ')).toBeNull();
    expect(liveTitle(42)).toBeNull();
  });
});
