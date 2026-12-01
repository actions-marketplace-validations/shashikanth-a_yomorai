import type { ReactNode } from 'react';
import type { Finding, FindingDetail, ReviewDetail } from '@yomorai/schemas';
import { Cls } from '../../components/ui.tsx';
import { isBox, type Box } from '../../lib/evidence.ts';
import { pct, sentence } from '../../lib/format.ts';

const r = (n: number) => (Math.round(n * 100) / 100).toString();
const boxText = (b: Box) => r(b.width) + '×' + r(b.height) + ' at ' + r(b.x) + ', ' + r(b.y);
const signed = (n: number) => (n > 0 ? '+' : '') + r(n);

function nodeText(v: unknown): string {
  if (!v || typeof v !== 'object') return String(v);
  const n = v as Record<string, unknown>;
  const parts = [
    n.tag ? '<' + String(n.tag) + '>' : null,
    n.role ? 'role ' + String(n.role) : null,
    n.name ? '“' + String(n.name) + '”' : n.name === '' ? 'no accessible name' : null,
    n.text ? 'text “' + String(n.text) + '”' : null,
    n.outcome ? 'outcome ' + String(n.outcome) : null,
    n.dialogOpen !== undefined ? (n.dialogOpen ? 'dialog open' : 'no dialog') : null,
    n.visible === false ? 'not visible' : null,
  ];
  return parts.filter(Boolean).join(' · ') || JSON.stringify(v);
}

/** Facts as sentences where their meaning is known; everything else verbatim. */
export function factLines(f: Finding): { key: string; text: ReactNode }[] {
  const facts = { ...(f.observation.facts as Record<string, unknown>) };
  const out: { key: string; text: ReactNode }[] = [];
  const take = (k: string) => {
    const v = facts[k];
    delete facts[k];
    return v;
  };
  const pb = take('productionBox');
  const vb = take('previewBox');
  const dx = take('dx');
  const dy = take('dy');
  if (isBox(pb) && isBox(vb)) {
    const mx = typeof dx === 'number' ? dx : vb.x - pb.x;
    const my = typeof dy === 'number' ? dy : vb.y - pb.y;
    if (mx || my)
      out.push({
        key: 'moved',
        text: (
          <>
            bounding box moved{' '}
            <b className="mono">
              {signed(mx)}px x, {signed(my)}px y
            </b>
          </>
        ),
      });
    if (pb.width !== vb.width || pb.height !== vb.height)
      out.push({
        key: 'size',
        text: (
          <>
            size{' '}
            <span className="mono">
              {r(pb.width)}×{r(pb.height)} → {r(vb.width)}×{r(vb.height)}
            </span>
          </>
        ),
      });
    out.push({
      key: 'boxes',
      text: (
        <span className="mono small muted">
          production {boxText(pb)} · preview {boxText(vb)}
        </span>
      ),
    });
  } else {
    if (isBox(pb))
      out.push({
        key: 'pb',
        text: (
          <>
            in production at <span className="mono">{boxText(pb)}</span>
          </>
        ),
      });
    if (isBox(vb))
      out.push({
        key: 'vb',
        text: (
          <>
            in preview at <span className="mono">{boxText(vb)}</span>
          </>
        ),
      });
  }
  const dw = take('dw');
  const dh = take('dh');
  if (typeof dw === 'number' || typeof dh === 'number')
    out.push({
      key: 'dwdh',
      text: (
        <>
          size change{' '}
          <span className="mono">
            {signed(Number(dw ?? 0))} w, {signed(Number(dh ?? 0))} h
          </span>
        </>
      ),
    });
  const changed = take('changed');
  if (changed && typeof changed === 'object') {
    for (const [prop, v] of Object.entries(changed as Record<string, { production?: unknown; preview?: unknown }>)) {
      out.push({
        key: 'c-' + prop,
        text: (
          <>
            <code>{prop}</code>{' '}
            <span className="mono">
              {String(v.production)} → {String(v.preview)}
            </span>
          </>
        ),
      });
    }
  }
  const rule = take('ruleId');
  if (typeof rule === 'string') {
    const impact = take('impact');
    const target = take('target');
    const help = take('help');
    const helpUrl = take('helpUrl');
    out.push({
      key: 'axe',
      text: (
        <>
          axe rule <code>{rule}</code> new in preview (impact: <b>{String(impact ?? 'unknown')}</b>)
          {target ? (
            <>
              {' '}
              at <code>{String(target)}</code>
            </>
          ) : null}
          {help ? <span className="muted"> — {String(help)}</span> : null}
          {typeof helpUrl === 'string' && (
            <>
              {' '}
              <a href={helpUrl} target="_blank" rel="noreferrer noopener">
                rule reference
              </a>
            </>
          )}
        </>
      ),
    });
    const engine = take('engine');
    if (engine) out.push({ key: 'engine', text: <span className="muted">measured by {String(engine)}</span> });
  }
  const step = take('step');
  const stepIndex = take('stepIndex');
  if (typeof stepIndex === 'number')
    out.push({
      key: 'step',
      text: (
        <>
          at step <b>{stepIndex + 1}</b> <code>{step ? JSON.stringify(step) : ''}</code>
        </>
      ),
    });
  const prod = take('production');
  const prev = take('preview');
  if (prod !== undefined)
    out.push({
      key: 'prod',
      text: (
        <>
          production: <span className="mono">{nodeText(prod)}</span>
        </>
      ),
    });
  if (prev !== undefined)
    out.push({
      key: 'prev',
      text: (
        <>
          preview: <span className="mono">{nodeText(prev)}</span>
        </>
      ),
    });
  const metric = take('metric');
  if (typeof metric === 'string')
    out.push({
      key: 'metric',
      text: (
        <>
          metric <code>{metric}</code>
        </>
      ),
    });
  const regions = take('pixelRegions');
  const count = take('pixelRegionCount');
  if (Array.isArray(regions)) out.push({ key: 'px', text: <>{String(count ?? regions.length)} region(s) of changed pixels</> });
  const consequence = take('consequenceOf');
  if (consequence)
    out.push({
      key: 'conseq',
      text: (
        <>
          a consequence of <code>{String(consequence)}</code> observed in the same scenario
        </>
      ),
    });
  const overlay = take('overlayBox');
  if (isBox(overlay))
    out.push({
      key: 'overlay',
      text: (
        <>
          overlaying element at <span className="mono">{boxText(overlay)}</span>
        </>
      ),
    });
  const position = take('position');
  if (position)
    out.push({
      key: 'position',
      text: (
        <>
          computed position <code>{String(position)}</code>
        </>
      ),
    });
  const controls = take('controls');
  if (Array.isArray(controls)) {
    for (const [i, c] of (controls as { selector?: string; box?: unknown; coveredRatio?: number }[]).entries()) {
      out.push({
        key: 'ctl' + i,
        text: (
          <>
            covers <b className="mono">{typeof c.coveredRatio === 'number' ? Math.round(c.coveredRatio * 100) + '%' : 'part'}</b> of control <code className="break">{c.selector}</code>
            {isBox(c.box) ? <span className="mono muted"> ({boxText(c.box)})</span> : null}
          </>
        ),
      });
    }
  }
  const newElement = take('newElement');
  if (newElement !== undefined) out.push({ key: 'new', text: newElement ? 'the element is new in preview' : 'the element exists in both environments' });
  const descendants = take('affectedDescendants');
  if (typeof descendants === 'number' && descendants > 0) out.push({ key: 'desc', text: <>{descendants} descendant element(s) moved with it</> });
  take('selector');
  for (const [k, v] of Object.entries(facts))
    out.push({
      key: k,
      text: (
        <>
          <code>{k}</code> <span className="mono break">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
        </>
      ),
    });
  return out;
}

export function ObservedBlock({ fd }: { fd: FindingDetail }) {
  const f = fd.finding;
  const o = f.observation;
  return (
    <section className="observed-block" data-testid="observed-block" aria-labelledby="observed-label">
      <h3 id="observed-label" className="block-label">
        Observed <span className="muted">· deterministic · {o.id}</span>
      </h3>
      <p className="observed-summary">{o.summary}</p>
      <ul className="fact-list">
        {factLines(f).map((l) => (
          <li key={l.key}>{l.text}</li>
        ))}
      </ul>
      <dl className="kv compact">
        <dt>Kind</dt>
        <dd className="mono">{o.kind}</dd>
        <dt>Category</dt>
        <dd>{sentence(o.category)}</dd>
        {o.selector && (
          <>
            <dt>Element</dt>
            <dd className="mono break">{o.selector}</dd>
          </>
        )}
        {o.component && (
          <>
            <dt>Component</dt>
            <dd className="mono">{o.component}</dd>
          </>
        )}
        <dt>Where</dt>
        <dd className="mono">
          {o.route} · {o.viewport} · {o.scenarioId} · {o.checkpoint}
        </dd>
        <dt>Failure</dt>
        <dd>{o.deterministicFailure ? <span className="tone-signal">deterministic failure observed</span> : 'no deterministic failure'}</dd>
        {o.environmentalCause && (
          <>
            <dt>Cause</dt>
            <dd className="mono">{o.environmentalCause.replace(/_/g, ' ')}</dd>
          </>
        )}
        <dt>Severity hint</dt>
        <dd className="mono">{o.severityHint}</dd>
        <dt>Completeness</dt>
        <dd className="mono">{pct(o.completeness)}</dd>
        {o.previewOnly && (
          <>
            <dt>Scope</dt>
            <dd>preview only — production did not run this step</dd>
          </>
        )}
      </dl>
    </section>
  );
}

export function AssessmentBlock({ fd, review, onEvidence }: { fd: FindingDetail; review: ReviewDetail | undefined; onEvidence: (id: string) => void }) {
  const f = fd.finding;
  const a = f.assessment;
  const g = f.gate;
  const intent = f.intentRef !== 'none' ? review?.intent?.items.find((i) => i.id === f.intentRef) : null;
  const changed = g.proposed !== null && (g.proposed !== g.decided || g.proposedSeverity !== g.decidedSeverity);
  return (
    <div className="stack">
      {a ? (
        <section className="ai-block" data-testid="ai-block" aria-labelledby="ai-label">
          <h3 id="ai-label" className="block-label">
            AI assessment · <span className="mono">{a.model}</span>
          </h3>
          <p className="small muted mono">prompt {a.promptVersion}</p>
          <p className="ai-text">{a.explanation}</p>
          {a.visualDescription && (
            <p className="ai-text">
              <span className="label">Visual description </span>
              {a.visualDescription}
            </p>
          )}
          {f.recommendedAction && (
            <p className="ai-text">
              <span className="label">Recommended action </span>
              {f.recommendedAction}
            </p>
          )}
          {intent && (
            <p className="small">
              Refers to intent <span className="mono">{intent.id}</span>: <span className="serif intent-inline">{intent.statement}</span>
            </p>
          )}
          <div className="small">
            <span className="label">Evidence of this finding </span>
            <span className="cite-list">
              {[...new Set([...f.productionEvidence, ...f.previewEvidence])].map((id) => (
                <button key={id} type="button" className="link-btn mono small" onClick={() => onEvidence(id)}>
                  {id}
                </button>
              ))}
            </span>
          </div>
        </section>
      ) : (
        <section className="ai-block empty" data-testid="ai-block" aria-labelledby="ai-label">
          <h3 id="ai-label" className="block-label">
            AI assessment
          </h3>
          <p className="muted">
            No model assessment for this finding: {g.proposed === null ? 'no reasoning model ran, or its output was rejected.' : 'the model output was not kept.'} The classification below was made by
            deterministic rules alone.
          </p>
        </section>
      )}
      <section className="gate-block" data-testid="gate-block" aria-labelledby="gate-label">
        <h3 id="gate-label" className="block-label">
          Gate <span className="muted">· deterministic decision</span>
        </h3>
        <table className="table gate-table">
          <thead>
            <tr>
              <th scope="col" />
              <th scope="col">Proposed by model</th>
              <th scope="col">Decided by gate</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="label">
                Classification
              </th>
              <td>{g.proposed ? <Cls value={g.proposed} /> : <span className="muted">no proposal</span>}</td>
              <td>
                <Cls value={g.decided} />
              </td>
            </tr>
            <tr>
              <th scope="row" className="label">
                Severity
              </th>
              <td className="mono">{g.proposedSeverity ?? '—'}</td>
              <td className="mono">{g.decidedSeverity}</td>
            </tr>
          </tbody>
        </table>
        {changed && (
          <p className="small" data-testid="gate-change">
            proposed <code>{g.proposed}</code> → <code>{g.decided}</code>
            {g.rules.length ? (
              <>
                : <code>{g.rules.join(', ')}</code>
              </>
            ) : null}
          </p>
        )}
        <p className="small muted">
          Rules applied:{' '}
          {g.rules.length
            ? g.rules.map((x) => (
                <code key={x} style={{ marginRight: 6 }}>
                  {x}
                </code>
              ))
            : 'none — the proposal was accepted as is.'}
        </p>
        <p className="small muted">
          Confidence <span className="mono">{pct(f.confidence)}</span> · evidence completeness <span className="mono">{pct(f.evidenceCompleteness)}</span>
        </p>
      </section>
    </div>
  );
}
