import type { EvidenceView, FindingDetail, PerfComparison, ReviewReport, RuntimeEvent, Scenario, ScenarioStep, StepOutcomes, ResourceTiming } from '@yomorai/schemas';
import { normaliseMessage } from '../../lib/evidence.ts';
import { bytes, dateTime, num, sha7 } from '../../lib/format.ts';

function target(t: unknown): string {
  if (!t || typeof t !== 'object') return '';
  const o = t as Record<string, unknown>;
  if (o.role) return 'role=' + String(o.role) + (o.name ? '[name="' + String(o.name) + '"]' : '');
  const [k, v] = Object.entries(o)[0] ?? ['', ''];
  return k + '=' + String(v);
}

export function stepText(s: ScenarioStep): string {
  switch (s.action) {
    case 'navigate':
      return 'navigate ' + s.path;
    case 'type':
      return 'type ' + JSON.stringify(s.text) + ' into ' + target(s.target);
    case 'select':
      return 'select ' + JSON.stringify(s.value) + ' in ' + target(s.target);
    case 'press':
      return 'press ' + s.key + (s.target ? ' on ' + target(s.target) : '');
    case 'checkpoint':
      return 'checkpoint ' + s.name;
    case 'assert':
      return 'assert ' + s.expect.kind + ('target' in s.expect ? ' ' + target(s.expect.target) : '');
    case 'waitFor':
      return 'wait for ' + (s.target ? target(s.target) : s.state);
    case 'scroll':
      return 'scroll ' + (s.to ?? target(s.target));
    default:
      return s.action + ' ' + target((s as { target?: unknown }).target);
  }
}

const OUTCOME_TONE: Record<string, string> = { succeeded: '', not_run: 'muted', blocked: 'tone-caution' };

export function StepsTab({
  scenario,
  prod,
  prev,
  prodEvents,
}: {
  scenario: Scenario | undefined;
  prod: StepOutcomes | undefined;
  prev: StepOutcomes | undefined;
  prodEvents: RuntimeEvent[] | undefined;
}) {
  if (!scenario) return <p className="muted">The scenario of this finding is not in the review.</p>;
  const stop = scenario.productionStopBefore;
  const blocked = (prodEvents ?? []).filter((e) => e.blockedBy);
  const cell = (o: StepOutcomes | undefined, i: number, previewOnly: boolean, env: 'production' | 'preview') => {
    if (env === 'production' && previewOnly) return <span className="tag caution">not run: preview only</span>;
    const s = o?.steps.find((x) => x.index === i);
    if (!s) return <span className="muted mono small">{o ? 'not reached' : 'not captured'}</span>;
    return (
      <span className={'mono small ' + (OUTCOME_TONE[s.outcome] ?? 'tone-signal')}>
        {s.outcome.replace(/_/g, ' ')}
        <span className="muted">
          {' '}
          · {Math.round(s.durationMs)}ms{s.dialogOpen ? ' · dialog open' : ' · no dialog'}
        </span>
        {s.message && <span className="step-msg">{s.message}</span>}
      </span>
    );
  };
  return (
    <div className="stack" data-testid="steps-tab">
      <p className="small">
        <b>{scenario.name}</b>{' '}
        <span className="mono muted">
          · {scenario.id} · {scenario.sources.join(', ')} · {scenario.impact}
        </span>
      </p>
      <table className="table steps-table">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Step</th>
            <th scope="col">Production</th>
            <th scope="col">Preview</th>
          </tr>
        </thead>
        <tbody>
          {scenario.steps.map((s, i) => {
            const previewOnly = (stop !== null && i >= stop) || scenario.removedInProduction.includes(i);
            return (
              <tr key={i}>
                <td className="mono">{i + 1}</td>
                <td className="mono small break">
                  {stepText(s)} {previewOnly && <span className="tag caution">preview only</span>}
                </td>
                <td>{cell(prod, i, previewOnly, 'production')}</td>
                <td>{cell(prev, i, false, 'preview')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {scenario.notes.length > 0 && (
        <ul className="plain-list small muted">
          {scenario.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <h3 className="section-title">Blocked production requests</h3>
      {blocked.length === 0 ? (
        <p className="muted small">{prodEvents ? 'None: the production guard blocked nothing in this scenario.' : 'Runtime events for production were not captured.'}</p>
      ) : (
        <ul className="ruled small">
          {blocked.map((e, i) => (
            <li key={i}>
              <code>{e.blockedBy === 'production_guard' ? 'blocked_by_production_guard' : 'blocked_by_' + e.blockedBy}</code>{' '}
              <span className="mono">
                {e.method ?? ''} {e.url}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ConsoleTab({
  prod,
  prev,
  prodNet,
  prevNet,
  ignored,
}: {
  prod: RuntimeEvent[] | undefined;
  prev: RuntimeEvent[] | undefined;
  prodNet: ResourceTiming | undefined;
  prevNet: ResourceTiming | undefined;
  ignored: ReviewReport['ignoredRuntimeEvents'];
}) {
  const key = (e: RuntimeEvent) => e.type + ' ' + normaliseMessage(e.message) + ' ' + normaliseMessage(e.url);
  const pk = new Map((prod ?? []).map((e) => [key(e), e]));
  const vk = new Map((prev ?? []).map((e) => [key(e), e]));
  const rows = [...[...vk].map(([k, e]) => ({ e, state: pk.has(k) ? 'both' : 'introduced' })), ...[...pk].filter(([k]) => !vk.has(k)).map(([, e]) => ({ e, state: 'resolved' }))];
  const path = (u: string) => {
    try {
      const x = new URL(u);
      return x.pathname + x.search;
    } catch {
      return u;
    }
  };
  const net = new Map<string, { a?: ResourceTiming['entries'][number]; b?: ResourceTiming['entries'][number] }>();
  for (const e of prodNet?.entries ?? []) net.set(normaliseMessage(path(e.url)), { ...net.get(normaliseMessage(path(e.url))), a: e });
  for (const e of prevNet?.entries ?? []) net.set(normaliseMessage(path(e.url)), { ...net.get(normaliseMessage(path(e.url))), b: e });
  const total = (t: ResourceTiming | undefined) => (t ? t.entries.reduce((s, e) => s + e.transferSize, 0) : null);
  return (
    <div className="stack-lg" data-testid="console-tab">
      <section className="stack">
        <h3 className="section-title">Console and runtime</h3>
        {!prod && !prev ? (
          <p className="muted small">Runtime events were not captured at this checkpoint.</p>
        ) : rows.length === 0 ? (
          <p className="muted small">No console errors, page errors or failed requests in either environment.</p>
        ) : (
          <ul className="ruled small">
            {rows.map(({ e, state }, i) => (
              <li key={i} className="event-row">
                <span className={'tag' + (state === 'introduced' ? ' signal' : state === 'resolved' ? ' intended' : '')}>
                  {state === 'introduced' ? 'introduced' : state === 'resolved' ? 'resolved' : 'both'}
                </span>
                <span className="mono">{e.type.replace(/_/g, ' ')}</span>
                <span className="break">{e.message}</span>
                {e.url && <span className="mono muted break">{e.url}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="stack">
        <h3 className="section-title">Ignored by rule</h3>
        {ignored.length === 0 ? (
          <p className="muted small">No events were ignored.</p>
        ) : (
          <ul className="ruled small">
            {ignored.map((x, i) => (
              <li key={i}>
                <span className="break">{x.message}</span>{' '}
                <span className="mono muted">
                  × {x.count} · rule {x.rule}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="stack">
        <h3 className="section-title">
          <span>Network</span>
          <span className="mono" style={{ textTransform: 'none', letterSpacing: 0 }}>
            {prodNet ? prodNet.entries.length + ' req · ' + bytes(total(prodNet)!) : '—'} → {prevNet ? prevNet.entries.length + ' req · ' + bytes(total(prevNet)!) : '—'}
          </span>
        </h3>
        {net.size === 0 ? (
          <p className="muted small">Resource timing was not captured at this checkpoint.</p>
        ) : (
          <div className="table-wrap" tabIndex={0}>
            <table className="table net-table">
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">Type</th>
                  <th scope="col" className="right">
                    Production
                  </th>
                  <th scope="col" className="right">
                    Preview
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...net].map(([k, { a, b }]) => {
                  const differs = !a || !b || a.status !== b.status;
                  return (
                    <tr key={k} className={differs ? 'row-changed' : ''}>
                      <td className="mono small break">{path((b ?? a)!.url)}</td>
                      <td className="mono small">{(b ?? a)!.type}</td>
                      <td className="num small">{a ? (a.status ?? '—') + ' · ' + bytes(a.transferSize) : 'absent'}</td>
                      <td className="num small">{b ? (b.status ?? '—') + ' · ' + bytes(b.transferSize) : 'absent'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const unit = (metric: string) => (metric === 'cls' ? '' : /bytes/i.test(metric) ? ' B' : metric === 'requestCount' ? '' : ' ms');
const val = (metric: string, v: number | null) => (v === null ? '—' : metric === 'cls' ? v.toFixed(3) : num(Math.round(v)) + unit(metric));

export function PerfTab({ comparisons, status }: { comparisons: PerfComparison[]; status: { status: string; reason?: string } | undefined }) {
  if (comparisons.length === 0) {
    return (
      <p className="muted" data-testid="perf-tab">
        No performance measurement for this route. {status ? 'Performance analysis: ' + status.status.replace(/_/g, ' ') + (status.reason ? ' — ' + status.reason + '.' : '.') : ''}
      </p>
    );
  }
  return (
    <div className="stack-lg" data-testid="perf-tab">
      {comparisons.map((c, i) => (
        <section key={i} className="stack">
          <h3 className="section-title">
            <span>
              {c.route} · {c.formFactor}
            </span>
            <span className="mono" style={{ textTransform: 'none', letterSpacing: 0 }}>
              measured by {c.provider}
            </span>
          </h3>
          <div className="table-wrap" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Production runs</th>
                  <th scope="col">Preview runs</th>
                  <th scope="col" className="right">
                    Median
                  </th>
                  <th scope="col" className="right">
                    Spread
                  </th>
                  <th scope="col" className="right">
                    Threshold
                  </th>
                  <th scope="col">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {c.metrics.map((m) => (
                  <tr key={m.metric}>
                    <td className="mono">{m.metric}</td>
                    <td className="mono small">{m.production.values.map((v) => val(m.metric, v)).join(', ') || '—'}</td>
                    <td className="mono small">{m.preview.values.map((v) => val(m.metric, v)).join(', ') || '—'}</td>
                    <td className="num">
                      {val(m.metric, m.production.median)} → {val(m.metric, m.preview.median)}
                    </td>
                    <td className="num">
                      {val(m.metric, m.production.spread)} / {val(m.metric, m.preview.spread)}
                    </td>
                    <td className="num">{val(m.metric, m.threshold)}</td>
                    <td title={m.reason}>
                      <span
                        className={
                          'tag' + (m.verdict === 'regression' ? ' signal' : m.verdict === 'improvement' ? ' intended' : m.verdict === 'incomparable' || m.verdict === 'not_measured' ? ' caution' : '')
                        }
                      >
                        {m.verdict}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

export function DiffTab({ diff }: { diff: FindingDetail['diff'] }) {
  if (diff.length === 0)
    return (
      <p className="muted" data-testid="diff-tab">
        No changed files could be tied to this finding’s route or component, or this deployment has no pull-request data.
      </p>
    );
  return (
    <div className="stack" data-testid="diff-tab">
      {diff.map((d) => (
        <section key={d.path} className="stack" style={{ gap: 8 }}>
          <h3 className="diff-file">
            <span className="mono break">{d.path}</span> <span className={'tag' + (d.impact === 'direct' ? '' : ' caution')}>{d.impact}</span>
          </h3>
          {d.patch === null ? (
            <p className="muted small">No patch text (binary or too large).</p>
          ) : (
            <pre className="code-block diff-block">
              {d.patch.split('\n').map((l, i) => (
                <span key={i} className={l.startsWith('+') ? 'diff-add' : l.startsWith('-') ? 'diff-del' : 'diff-ctx'}>
                  {l || ' '}
                </span>
              ))}
            </pre>
          )}
        </section>
      ))}
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = { verified: 'verified', integrity_failed: 'integrity failed', expired: 'expired', missing: 'missing' };

export function ProvenanceTab({ items, focus }: { items: EvidenceView[]; focus: string | null }) {
  return (
    <div className="stack" data-testid="provenance-tab">
      <p className="small muted">Every item is read back from storage and hashed when listed; only a matching hash counts as verified.</p>
      <ul className="prov-list">
        {items.map((e) => (
          <li key={e.id} id={'prov-' + e.id} className={'prov-item' + (focus === e.id ? ' focus-node' : '')} data-status={e.status} tabIndex={-1}>
            <div className="prov-head">
              <span className="mono">{e.kind.replace(/_/g, ' ')}</span>
              <span className="label">
                {e.metadata.environment}
                {e.metadata.pass > 1 ? ' · pass ' + e.metadata.pass : ''}
              </span>
              <span className={'tag' + (e.status === 'verified' ? ' intended' : ' signal')}>{STATUS_TEXT[e.status] ?? e.status}</span>
            </div>
            <dl className="kv compact">
              <dt>ID</dt>
              <dd className="mono">{e.id}</dd>
              <dt>SHA-256</dt>
              <dd className="mono break">{e.sha256}</dd>
              <dt>Captured</dt>
              <dd className="mono">{dateTime(e.metadata.timestamp)}</dd>
              <dt>Browser</dt>
              <dd className="mono">
                {e.metadata.browserProvider} {e.metadata.browserVersion}
              </dd>
              <dt>Deployment</dt>
              <dd className="mono">
                {e.metadata.deploymentId} · commit {sha7(e.metadata.commitSha)}
              </dd>
              <dt>Scenario</dt>
              <dd className="mono break">
                {e.metadata.scenarioId} · {e.metadata.checkpoint}
              </dd>
              <dt>Execution</dt>
              <dd className="mono">
                {e.metadata.executionId} · attempt {e.metadata.attempt}
              </dd>
              <dt>Size</dt>
              <dd className="mono">
                {bytes(e.bytes)} · {e.contentType}
              </dd>
              {e.expiresAt && (
                <>
                  <dt>Expires</dt>
                  <dd className="mono">{dateTime(e.expiresAt)}</dd>
                </>
              )}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
