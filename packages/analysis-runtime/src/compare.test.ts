import { describe, expect, it } from 'vitest';
import { Observation } from '@yomorai/schemas';
import { compareRuntime } from './compare.ts';
import { normalizeEvent, normalizeMessage, normalizeUrl } from './normalize.ts';
import { CONTEXT, EVIDENCE, event } from './testing.ts';

const common = { context: CONTEXT, evidence: EVIDENCE, idPrefix: 'rt' };
const typeError = event({ type: 'page_error', message: "TypeError: Cannot read properties of undefined (reading 'map')", stack: 'TypeError: x\n    at Tabs (app.js:1:1)', stepIndex: 2 });

describe('normalizeEvent', () => {
  it('[RUNTIME-002] strips origins, ports, hashes, ids, numbers and timestamps from URLs', () => {
    expect(normalizeUrl('https://app.example.com/assets/main.3f9a1b2c4d.js')).toBe('/assets/main.<hash>.js');
    expect(normalizeUrl('http://localhost:4173/assets/main.77aa01bc9d.js')).toBe('/assets/main.<hash>.js');
    expect(normalizeUrl('https://x.test/api/orders/1234?ts=1764496800000&page=2#top')).toBe('/api/orders/<n>?page=<n>&ts=<n>');
    expect(normalizeUrl('https://x.test/u/3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f/avatar')).toBe('/u/<uuid>/avatar');
    expect(normalizeUrl('https://x.test/assets/index-BX3kd9Zp.js')).toBe('/assets/index-<hash>.js');
    expect(normalizeUrl('https://x.test/defaced/feedback')).toBe('/defaced/feedback');
  });

  it('[RUNTIME-002] gives the same key to the same event in production and preview', () => {
    const production = event({
      type: 'http_error',
      status: 500,
      url: 'https://app.example.com/api/cart/881?t=1764496800',
      message: 'GET https://app.example.com/api/cart/881?t=1764496800 500',
      timestamp: '2026-11-30T10:00:00.000Z',
    });
    const preview = event({
      type: 'http_error',
      status: 500,
      url: 'https://pr-7.preview.example.com:8443/api/cart/902?t=1764500400',
      message: 'GET https://pr-7.preview.example.com:8443/api/cart/902?t=1764500400 500',
      timestamp: '2026-11-30T11:00:00.000Z',
    });
    expect(normalizeEvent(preview)).toBe(normalizeEvent(production));
    expect(normalizeEvent(production)).toBe('http_error | GET /api/cart/<n>?t=<n> 500 | /api/cart/<n>?t=<n> | 500');
  });

  it('[RUNTIME-002] keeps what distinguishes events: type, message, path and status', () => {
    const base = event({ type: 'http_error', status: 500, url: 'https://x.test/api/cart', message: 'failed' });
    const keys = [base, { ...base, status: 404 }, { ...base, url: 'https://x.test/api/user' }, { ...base, message: 'other' }, { ...base, type: 'request_failed' as const }].map(normalizeEvent);
    expect(new Set(keys).size).toBe(5);
    expect(normalizeMessage('Request 3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f failed at 2026-11-30T10:00:00.000Z after 3 retries')).toBe('Request <uuid> failed at <time> after 3 retries');
  });
});

describe('compareRuntime', () => {
  it('[RUNTIME-002] reports an error only in preview as introduced, citing both event lists', () => {
    const shared = event({ type: 'console_error', message: 'Failed to load https://app.example.com/assets/font.3f9a1b2c4d.woff2' });
    const sharedPreview = { ...shared, message: 'Failed to load https://preview.example.com/assets/font.77aa01bc9d.woff2' };
    const r = compareRuntime({ production: [shared], preview: [sharedPreview, typeError, typeError], ignore: [], ...common });
    expect(r.observations.map((o) => o.kind)).toEqual(['introduced_page_error']);
    const o = r.observations[0]!;
    expect(o).toMatchObject({ id: 'rt-1', category: 'runtime', deterministicFailure: true, severityHint: 'high', productionEvidence: ['rt-prod-1'], previewEvidence: ['rt-prev-1'] });
    expect(o.facts).toMatchObject({ count: 2, stepIndices: [2], productionEvents: 1, previewEvents: 3 });
    expect(o.facts.stack).toContain('at Tabs');
    expect(r.introduced.map((g) => g.count)).toEqual([2]);
    expect(r.resolved).toEqual([]);
    expect(Observation.parse(o)).toEqual(o);
  });

  it('[RUNTIME-002] reports events only in production as resolved, as information', () => {
    const r = compareRuntime({ production: [typeError], preview: [], ignore: [], ...common });
    expect(r.observations.map((o) => [o.kind, o.severityHint, o.deterministicFailure])).toEqual([['resolved_page_error', 'info', false]]);
  });

  it('[RUNTIME-001] covers every recorded event type and grades warnings low without calling them failures', () => {
    const preview = [
      event({ type: 'unhandled_rejection', message: 'Error: boom' }),
      event({ type: 'console_error', message: 'bad' }),
      event({ type: 'console_warning', message: 'deprecated' }),
      event({ type: 'http_error', message: 'not found', status: 404, url: 'https://x.test/api/a' }),
      event({ type: 'request_failed', message: 'net::ERR_FAILED', url: 'https://x.test/api/b' }),
      event({ type: 'csp_violation', message: "Refused to load script (script-src 'self')" }),
    ];
    const r = compareRuntime({ production: [], preview, ignore: [], ...common });
    expect(Object.fromEntries(r.observations.map((o) => [o.kind, [o.severityHint, o.deterministicFailure]]))).toEqual({
      introduced_unhandled_rejection: ['high', true],
      introduced_console_error: ['medium', true],
      introduced_console_warning: ['low', false],
      introduced_http_error: ['medium', true],
      introduced_request_failed: ['medium', true],
      introduced_csp_violation: ['medium', true],
    });
  });

  it('[RUNTIME-003] applies no ignore rule unless one is configured', () => {
    const warning = event({ type: 'console_warning', message: '[analytics] tracker blocked', url: 'https://cdn.analytics.example/t.js' });
    const r = compareRuntime({ production: [], preview: [warning], ignore: [], ...common });
    expect(r.ignored).toEqual([]);
    expect(r.observations.map((o) => o.kind)).toEqual(['introduced_console_warning']);
  });

  it('[RUNTIME-003] counts and lists events left out by a configured rule', () => {
    const warning = event({ type: 'console_warning', message: '[analytics] tracker blocked', url: 'https://cdn.analytics.example/t.js' });
    const ignore = [{ pattern: 'cdn.analytics.example/*', reason: 'third-party analytics' }];
    const r = compareRuntime({ production: [warning], preview: [warning, warning, typeError], ignore, ...common });
    expect(r.ignored).toEqual([{ message: '[analytics] tracker blocked', rule: 'cdn.analytics.example/*', count: 3 }]);
    expect(r.observations.map((o) => o.kind)).toEqual(['introduced_page_error']);
    const byRegex = compareRuntime({ production: [], preview: [warning], ignore: [{ pattern: '/^\\[analytics\\]/', reason: 'third-party analytics' }], ...common });
    expect(byRegex.ignored).toHaveLength(1);
    expect(byRegex.observations).toEqual([]);
  });

  it('[RUNTIME-003] accounts for every event: compared, ignored or blocked', () => {
    const guarded = event({ type: 'request_failed', message: 'blocked by guard', url: 'https://app.example.com/api/orders', method: 'POST', blockedBy: 'production_guard' });
    const blockedNav = event({ type: 'navigation_blocked', message: 'navigation to https://evil.example blocked', blockedBy: 'navigation_allowlist' });
    const r = compareRuntime({ production: [guarded, typeError], preview: [typeError, blockedNav], ignore: [], ...common });
    expect(r.observations).toEqual([]);
    expect(r.blocked).toEqual({ production: [guarded], preview: [blockedNav] });
  });

  it('[SCEN-008] reports preview errors from steps production never ran as preview-only, not as introduced', () => {
    const late = event({ type: 'http_error', message: 'POST /api/contact 500', status: 500, method: 'POST', url: 'https://preview.example.com/api/contact', stepIndex: 3 });
    const r = compareRuntime({ production: [], preview: [late], ignore: [], productionStoppedBefore: 3, ...common });
    expect(r.introduced).toEqual([]);
    expect(r.observations).toHaveLength(1);
    expect(r.observations[0]).toMatchObject({ kind: 'preview_only_http_error', previewOnly: true, productionEvidence: [], deterministicFailure: false, completeness: 0.5 });
    expect(r.observations[0]!.summary).toContain('no production comparison');
  });

  it('[CLASS-004] returns a gap and no observation when one environment has no event list', () => {
    const r = compareRuntime({ production: null, preview: [typeError], ignore: [], ...common });
    expect(r.observations).toEqual([]);
    expect(r.introduced).toEqual([]);
    expect(r.gaps).toEqual([{ kind: 'runtime_events', environment: 'production', reason: expect.any(String) }]);
  });
});
