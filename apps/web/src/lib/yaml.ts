/** A YAML rendering of plain JSON data, for showing a configuration draft as `yomorai.config.yaml`. */
const PLAIN = /^[A-Za-z_./][\w ./@*:-]*$/;
const RESERVED = /^(true|false|null|yes|no|on|off|~|-?\d[\d_.e+-]*)$/i;

function scalar(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  if (s === '' || !PLAIN.test(s) || RESERVED.test(s) || s.endsWith(':') || s.includes(': ') || s.includes(' #')) return JSON.stringify(s);
  return s;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function lines(v: unknown, indent: string): string[] {
  if (Array.isArray(v)) {
    if (v.length === 0) return [];
    return v.flatMap((item) => {
      if (isObj(item) || Array.isArray(item)) {
        const inner = lines(item, indent + '  ');
        if (inner.length === 0) return [indent + '- ' + (Array.isArray(item) ? '[]' : '{}')];
        return [indent + '- ' + inner[0]!.slice(indent.length + 2), ...inner.slice(1)];
      }
      return [indent + '- ' + scalar(item)];
    });
  }
  if (isObj(v)) {
    return Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .flatMap(([k, x]) => {
        const key = indent + (PLAIN.test(k) && !RESERVED.test(k) ? k : JSON.stringify(k)) + ':';
        if (Array.isArray(x)) return x.length === 0 ? [key + ' []'] : [key, ...lines(x, indent + '  ')];
        if (isObj(x)) return Object.keys(x).length === 0 ? [key + ' {}'] : [key, ...lines(x, indent + '  ')];
        return [key + ' ' + scalar(x)];
      });
  }
  return [indent + scalar(v)];
}

export const toYaml = (v: unknown): string => lines(v, '').join('\n') + '\n';
