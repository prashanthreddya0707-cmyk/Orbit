import { describe, expect, it } from 'vitest';
import {
  MATCH_THRESHOLD, bestMatch, matchScore, parseCommand,
} from '../../supabase/functions/_shared/matching';

// These import the exact module the deployed telegram-webhook function imports,
// rather than a copy of its logic — so a change to the real matcher is what
// these assertions are made against.

describe('parseCommand', () => {
  it('splits a bare command from its argument', () => {
    expect(parseCommand('/done submit essay')).toEqual({ command: '/done', argument: 'submit essay' });
  });

  it('strips the @BotName suffix Telegram adds in group chats', () => {
    expect(parseCommand('/today@OrbitBot')).toEqual({ command: '/today', argument: '' });
  });

  it('lower-cases the command so /TODAY still routes', () => {
    expect(parseCommand('/TODAY').command).toBe('/today');
  });

  it('treats plain text as an argument with no command', () => {
    expect(parseCommand('hello there')).toEqual({ command: '', argument: 'hello there' });
  });

  it('collapses the extra whitespace a phone keyboard tends to add', () => {
    expect(parseCommand('  /done   buy   milk  ')).toEqual({ command: '/done', argument: 'buy milk' });
  });

  it('handles an empty message without throwing', () => {
    expect(parseCommand('')).toEqual({ command: '', argument: '' });
  });
});

describe('matchScore', () => {
  it('scores an exact match highest', () => {
    expect(matchScore('call home', 'Call home')).toBe(1);
  });

  it('ranks prefix above substring above word overlap', () => {
    const prefix = matchScore('read chapter', 'Read chapter 4 of the notes');
    const substring = matchScore('chapter 4', 'Read chapter 4 of the notes');
    const overlap = matchScore('notes chapter', 'Read chapter 4 of the notes');
    expect(prefix).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(overlap);
  });

  it('scores an unrelated string at zero', () => {
    expect(matchScore('buy milk', 'Submit databases coursework')).toBe(0);
  });

  it('returns zero for empty input rather than matching everything', () => {
    expect(matchScore('', 'Call home')).toBe(0);
    expect(matchScore('call', '')).toBe(0);
  });
});

describe('bestMatch', () => {
  const tasks = [
    { id: 'a', title: 'Read chapter 4 of the databases notes' },
    { id: 'b', title: 'Call home' },
    { id: 'c', title: 'Submit coursework' },
  ];

  it('picks the intended task from a partial phrase', () => {
    expect(bestMatch('call home', tasks, (t) => t.title)?.item.id).toBe('b');
  });

  it('picks on a distinctive substring', () => {
    expect(bestMatch('databases notes', tasks, (t) => t.title)?.item.id).toBe('a');
  });

  // The important one: completing the wrong task silently destroys real work,
  // so a weak match must produce no action at all.
  it('refuses to guess when nothing clears the threshold', () => {
    expect(bestMatch('something else entirely', tasks, (t) => t.title)).toBeNull();
  });

  it('refuses on an empty argument', () => {
    expect(bestMatch('', tasks, (t) => t.title)).toBeNull();
  });

  it('returns null for an empty candidate list', () => {
    expect(bestMatch('call home', [], (t: { title: string }) => t.title)).toBeNull();
  });

  it('only ever returns a match at or above the threshold', () => {
    const match = bestMatch('coursework', tasks, (t) => t.title);
    expect(match!.score).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });
});
