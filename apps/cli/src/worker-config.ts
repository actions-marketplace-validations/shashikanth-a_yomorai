/**
 * DEPLOYOPS-006: what the generated Cloudflare configuration must say for the review steps to fit the
 * platform: an explicit CPU limit per invocation (comparison steps need more than the 30 s default; the
 * Paid maximum is 300,000 ms) and smart placement for the control-plane Worker.
 */

export const CPU_LIMIT_MS = 300_000;

/** Wrangler's JSONC: comments and trailing commas removed, strings left alone. */
export function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

export interface WorkerConfigCheck {
  status: 'pass' | 'warn' | 'fail';
  reason: string;
}

/** Checks a Worker configuration for `plan` (`paid` or `free`). A missing CPU limit is an error on a paid plan. */
export function checkWorkerConfig(text: string, plan: 'paid' | 'free'): WorkerConfigCheck {
  let config: { limits?: { cpu_ms?: unknown }; placement?: { mode?: unknown } };
  try {
    config = parseJsonc(text) as typeof config;
  } catch (error) {
    return { status: 'fail', reason: 'the Worker configuration is not valid JSONC: ' + (error instanceof Error ? error.message : String(error)) };
  }
  const cpu = Number(config.limits?.cpu_ms);
  const problems: string[] = [];
  let status: WorkerConfigCheck['status'] = 'pass';
  if (!Number.isFinite(cpu) || cpu <= 0) {
    problems.push('no CPU limit (`limits.cpu_ms`) is set; comparison steps need up to ' + CPU_LIMIT_MS + ' ms');
    status = plan === 'paid' ? 'fail' : 'warn';
  } else if (cpu > CPU_LIMIT_MS) {
    problems.push('`limits.cpu_ms` is ' + cpu + ', above the platform maximum of ' + CPU_LIMIT_MS);
    status = 'fail';
  }
  if (config.placement?.mode !== 'smart') {
    problems.push('smart placement (`placement.mode: "smart"`) is not enabled for the control-plane Worker');
    if (status === 'pass') status = 'warn';
  }
  return { status, reason: problems.length ? problems.join('; ') : 'CPU limit ' + cpu + ' ms and smart placement are configured' };
}
