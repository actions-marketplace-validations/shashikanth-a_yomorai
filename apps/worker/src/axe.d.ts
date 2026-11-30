/** axe-core's browser bundle, imported as text (see the `rules` entry in wrangler.jsonc). */
declare module 'axe-core/axe.min.js' {
  const source: string;
  export default source;
}

declare module '*.txt' {
  const text: string;
  export default text;
}

