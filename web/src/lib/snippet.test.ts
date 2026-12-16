import { describe, expect, it } from 'vitest';
import { plainSnippet, splitSnippet } from './snippet';

describe('splitSnippet', () => {
  it('splits on the match markers', () => {
    expect(splitSnippet('add \u0001retry\u0002 with \u0001backoff\u0002.')).toEqual([
      { text: 'add ', match: false },
      { text: 'retry', match: true },
      { text: ' with ', match: false },
      { text: 'backoff', match: true },
      { text: '.', match: false },
    ]);
  });
  it('returns plain text unchanged', () => {
    expect(splitSnippet('no matches')).toEqual([{ text: 'no matches', match: false }]);
    expect(splitSnippet('')).toEqual([]);
  });
  it('keeps HTML as literal text', () => {
    const segs = splitSnippet('<img src=x onerror=alert(1)> \u0001<b>hit</b>\u0002');
    expect(segs).toEqual([
      { text: '<img src=x onerror=alert(1)> ', match: false },
      { text: '<b>hit</b>', match: true },
    ]);
  });
  it('tolerates unbalanced markers', () => {
    expect(splitSnippet('a \u0001open')).toEqual([{ text: 'a ', match: false }, { text: 'open', match: true }]);
    expect(splitSnippet('stray\u0002 close')).toEqual([{ text: 'stray close', match: false }]);
    expect(splitSnippet('\u0001a\u0001b\u0002')).toEqual([{ text: 'ab', match: true }]);
  });
  it('plainSnippet removes markers', () => expect(plainSnippet('x \u0001y\u0002 z')).toBe('x y z'));
});
