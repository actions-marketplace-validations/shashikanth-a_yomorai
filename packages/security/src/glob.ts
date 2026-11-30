const escapeRe = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');

/** Minimal path glob: "**" any path, "*" any run without "/", "?" one character. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += escapeRe(c);
  }
  return new RegExp('^' + re + '$');
}

export const matchesGlob = (glob: string, value: string): boolean => globToRegExp(glob).test(value);
export const matchesAnyGlob = (globs: string[], value: string): boolean => globs.some((g) => matchesGlob(g, value));

/** URL globs treat "*" as "anything", since URLs are not path-segment shaped past the origin. */
export function matchesUrlGlob(glob: string, url: string): boolean {
  const re = glob
    .split('*')
    .map((p) => escapeRe(p).replace(/\?/g, '\\?'))
    .join('.*');
  return new RegExp('^' + re + '$').test(url);
}
