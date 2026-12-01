import { describe, expect, it } from 'vitest';
import { nextLink } from './client.ts';
import { COMMENT_BODY_MAX, bodyWithMarker, isValidBranchName, truncateMarkdown, truncateText } from './limits.ts';

describe('text limits', () => {
  it('[GH-001] leaves short text alone and never splits a surrogate pair when cutting', () => {
    expect(truncateText('short', 100)).toBe('short');
    const cut = truncateText('a'.repeat(9) + '😀'.repeat(20), 22);
    expect(cut.length).toBeLessThanOrEqual(22);
    expect(cut.endsWith('…truncated')).toBe(true);
    expect(/[\ud800-\udbff]$/.test(cut.slice(0, -'…truncated'.length - 2))).toBe(false);
  });

  it('[GH-002] closes an open code fence, drops a half-cut tag and keeps the marker last', () => {
    const fenced = truncateMarkdown('intro\n~~~~\n' + 'line\n'.repeat(2000), 3000);
    expect(fenced.length).toBeLessThanOrEqual(3000);
    expect(fenced).toMatch(/\n~~~~\n\n…truncated$/);
    const closed = truncateMarkdown('```\ncode\n```\n' + 'text '.repeat(2000), 3000);
    expect(closed.match(/```/g)).toHaveLength(2);
    expect(truncateMarkdown('x'.repeat(2970) + '<details><summary>' + 'y'.repeat(100), 3000)).not.toMatch(/<[^>]*$/);
    const body = bodyWithMarker('z'.repeat(COMMENT_BODY_MAX * 2), 'review');
    expect(body.length).toBeLessThanOrEqual(COMMENT_BODY_MAX);
    expect(body.endsWith('…truncated\n\n<!-- yomorai:review -->')).toBe(true);
  });

  it('[TESTGEN-004] accepts plain branch names only', () => {
    for (const ok of ['main', 'yomorai/tests-rev_1', 'release/1.2']) expect(isValidBranchName(ok), ok).toBe(true);
    for (const bad of ['', '-x', 'a..b', 'a b', 'refs/heads/../main', 'x.lock', 'a//b', '/a', 'a/', 'HEAD', 'a~1', 'a:b', '.hidden']) expect(isValidBranchName(bad), bad).toBe(false);
  });

  it('[LIFE-010] reads the next page from a Link header', () => {
    expect(nextLink('<https://api.github.com/x?page=1>; rel="prev", <https://api.github.com/x?page=3>; rel="next"')).toBe('https://api.github.com/x?page=3');
    expect(nextLink('<https://api.github.com/x?page=1>; rel="prev"')).toBeNull();
    expect(nextLink(null)).toBeNull();
  });
});
