import type { ReactNode } from 'react';

const KEYWORDS = new Set('import from export const let var await async function return if else for of in new test expect describe type interface true false null undefined'.split(' '));
const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;

/** A light TypeScript highlighter: comments, strings, numbers and keywords. Text is never parsed as HTML. */
export function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of code.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(code.slice(last, at));
    const [text, comment, str, number, word] = m;
    if (comment)
      out.push(
        <span key={i++} className="c">
          {text}
        </span>,
      );
    else if (str)
      out.push(
        <span key={i++} className="s">
          {text}
        </span>,
      );
    else if (number)
      out.push(
        <span key={i++} className="n">
          {text}
        </span>,
      );
    else if (word && KEYWORDS.has(word))
      out.push(
        <span key={i++} className="k">
          {text}
        </span>,
      );
    else out.push(text);
    last = at + text.length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

export function Code({ code, label }: { code: string; label: string }) {
  return (
    <pre className="code-block" aria-label={label} tabIndex={0}>
      <code>{highlight(code)}</code>
    </pre>
  );
}
