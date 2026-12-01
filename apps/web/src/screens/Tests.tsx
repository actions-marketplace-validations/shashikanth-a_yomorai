import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { TestCandidate, TestExportRequest, TestExportResponse } from '@yomorai/schemas';
import { isApiFailure, repoPath, sendJson } from '../api/client.ts';
import { keys, useRepo, useTests } from '../api/queries.ts';
import { Code } from '../components/Code.tsx';
import { CopyButton, Dialog, Empty, ErrorPanel, PageHead, SkeletonRows } from '../components/ui.tsx';
import { dateTime, downloadBlob } from '../lib/format.ts';
import { useRepoName, useRights } from '../lib/repo.ts';
import { stepText } from './viewer/Other.tsx';

const STATE_TONE: Record<TestCandidate['state'], string> = { proposed: '', approved: 'intended', rejected: 'signal', exported: 'intended', invalid: 'caution' };
const SELF_TONE: Record<string, string> = { passed: 'intended', failed: 'signal', not_run: 'caution' };

function ExportDialog({ open, onClose, repository, candidates, defaultBranch }: { open: boolean; onClose: () => void; repository: string; candidates: TestCandidate[]; defaultBranch: string | null }) {
  const client = useQueryClient();
  const [mode, setMode] = useState<TestExportRequest['mode']>('files');
  const [branch, setBranch] = useState('yomorai/tests-' + new Date().toISOString().slice(0, 10));
  const [directory, setDirectory] = useState('tests/yomorai');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TestExportResponse | null>(null);
  const branchValid = /^[A-Za-z0-9._/-]{1,100}$/.test(branch);
  const run = useMutation({
    mutationFn: () =>
      sendJson<TestExportResponse>('POST', repoPath(repository) + '/tests/export', { candidateIds: candidates.map((c) => c.id), mode, directory, ...(mode === 'pull_request' ? { branch } : {}) }),
    onSuccess: (r) => {
      setResult(r);
      setError(null);
      void client.invalidateQueries({ queryKey: keys.tests(repository) });
    },
    onError: (e) => setError(isApiFailure(e) ? e.message + ' (' + e.code + ')' + (e.issues.length ? ': ' + e.issues.map((i) => i.path + ' ' + i.message).join('; ') : '') : 'The export failed.'),
  });
  const close = () => {
    setResult(null);
    setError(null);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      wide
      title={'Export ' + candidates.length + ' test candidate' + (candidates.length === 1 ? '' : 's')}
      footer={
        result ? (
          <button type="button" className="btn" onClick={close}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={run.isPending || (mode === 'pull_request' && !branchValid) || candidates.length === 0} onClick={() => run.mutate()}>
              Export
            </button>
          </>
        )
      }
    >
      {!result ? (
        <>
          <fieldset className="radio-set">
            <legend className="label">Export as</legend>
            {(
              [
                ['files', 'Files', 'Download the test files.'],
                ['patch', 'Patch', 'A patch you apply yourself.'],
                ['pull_request', 'Pull request to a new branch', 'Creates a new branch and opens a pull request.'],
              ] as const
            ).map(([v, l, h]) => (
              <label key={v} className="radio">
                <input type="radio" name="export-mode" value={v} checked={mode === v} onChange={() => setMode(v)} />
                <span>
                  <b>{l}</b> <span className="muted small">{h}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="field">
            <label htmlFor="exp-dir">Directory</label>
            <input id="exp-dir" className="input mono" value={directory} onChange={(e) => setDirectory(e.target.value)} />
          </div>
          {mode === 'pull_request' && (
            <div className="field">
              <label htmlFor="exp-branch">New branch</label>
              <input id="exp-branch" className="input mono" value={branch} onChange={(e) => setBranch(e.target.value)} aria-invalid={!branchValid} aria-describedby="exp-branch-hint" />
              <span id="exp-branch-hint" className={branchValid ? 'hint' : 'err'}>
                {branchValid ? 'The branch must not exist yet.' : 'Letters, digits, . _ / - only, up to 100 characters.'}
              </span>
            </div>
          )}
          <div className="notice" data-testid="export-statement">
            <div className="grow small">
              {mode === 'pull_request' ? (
                <>
                  Target branch: <code>{branch || '—'}</code>, opened against <code>{defaultBranch ?? 'the default branch'}</code>.{' '}
                </>
              ) : (
                <>
                  Target: <code>{directory}/</code> in a {mode === 'files' ? 'download' : 'patch'}; no branch is created.{' '}
                </>
              )}
              <b>Nothing is merged.</b> The tests land only where you put them; a pull request waits for your review like any other.
            </div>
          </div>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
        </>
      ) : (
        <div className="stack" data-testid="export-result">
          {result.pullRequest && (
            <p>
              Pull request{' '}
              <a href={result.pullRequest.url} target="_blank" rel="noreferrer noopener">
                #{result.pullRequest.number}
              </a>{' '}
              opened from <code>{result.pullRequest.branch}</code>. Nothing was merged.
            </p>
          )}
          {result.patch && (
            <div className="btn-row">
              <button type="button" className="btn" onClick={() => downloadBlob(new Blob([result.patch!], { type: 'text/x-diff' }), 'yomorai-tests.patch')}>
                Download patch
              </button>
              <CopyButton text={result.patch} label="Copy patch" />
            </div>
          )}
          {result.files.map((f) => (
            <div key={f.path} className="stack" style={{ gap: 6 }}>
              <div className="btn-row">
                <span className="mono small">{f.path}</span>
                <button type="button" className="btn small" onClick={() => downloadBlob(new Blob([f.content], { type: 'text/plain' }), f.path.split('/').pop() ?? 'test.ts')}>
                  Download
                </button>
              </div>
            </div>
          ))}
          <p className="small muted">Nothing was merged.</p>
        </div>
      )}
    </Dialog>
  );
}

function Detail({ c, repository }: { c: TestCandidate; repository: string }) {
  const rights = useRights(repository);
  const repo = useRepo(repository);
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => sendJson<TestCandidate>('POST', '/api/tests/' + encodeURIComponent(c.id) + '/decision', { decision }),
    onSuccess: () => {
      setError(null);
      void client.invalidateQueries({ queryKey: keys.tests(repository) });
    },
    onError: (e) => setError(isApiFailure(e) ? e.message + ' (' + e.code + ')' : 'The decision failed.'),
  });
  const decidable = c.state === 'proposed';
  return (
    <article className="detail-pane" aria-labelledby="tc-title" data-testid="test-detail">
      <div>
        <div className="label">Test candidate · {c.id}</div>
        <h2 id="tc-title">{c.name}</h2>
        <p className="small muted">
          from review{' '}
          <Link to={'/' + repository + '/reviews/' + c.reviewId} className="mono">
            {c.reviewId}
          </Link>{' '}
          · scenario <span className="mono">{c.scenarioId}</span>
        </p>
      </div>
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={!rights.maintainer || !decidable || decide.isPending} onClick={() => decide.mutate('approve')}>
          Approve
        </button>
        <button type="button" className="btn danger" disabled={!rights.maintainer || !decidable || decide.isPending} onClick={() => decide.mutate('reject')}>
          Reject
        </button>
        <button type="button" className="btn" disabled={!rights.maintainer || c.state !== 'approved'} onClick={() => setExporting(true)}>
          Export…
        </button>
      </div>
      {!rights.maintainer && rights.loaded && <p className="why">{rights.reason}</p>}
      {rights.maintainer && !decidable && (
        <p className="why">
          {c.state === 'approved' ? 'Approved' : c.state === 'rejected' ? 'Rejected' : c.state === 'exported' ? 'Exported' : 'Invalid'}
          {c.decidedBy ? ' by ' + c.decidedBy : ''}
          {c.decidedAt ? ' on ' + dateTime(c.decidedAt) : ''}. {c.state === 'approved' ? 'It can be exported.' : ''}
        </p>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <dl className="kv">
        <dt>State</dt>
        <dd>
          <span className={'tag ' + STATE_TONE[c.state]} data-testid="test-state">
            {c.state}
          </span>
        </dd>
        <dt>Self-check</dt>
        <dd>
          <span className={'tag ' + (SELF_TONE[c.selfCheck.status] ?? '')}>{c.selfCheck.status.replace(/_/g, ' ')}</span> <span className="small muted">{c.selfCheck.message}</span>
        </dd>
        <dt>Preserves</dt>
        <dd>{c.preservedBehaviour}</dd>
        <dt>Expected</dt>
        <dd>{c.expectedOutcome}</dd>
        <dt>Route</dt>
        <dd className="mono">{c.route}</dd>
        <dt>Viewport</dt>
        <dd className="mono">{c.preconditions.viewport}</dd>
        <dt>Auth</dt>
        <dd className="mono">{c.preconditions.authProfile ?? 'none'}</dd>
        <dt>Seed sets</dt>
        <dd className="mono">{c.preconditions.seedSets.join(', ') || 'none'}</dd>
        <dt>Evidence</dt>
        <dd className="mono small">{c.evidenceRefs.join(', ')}</dd>
      </dl>
      <div className="stack" style={{ gap: 6 }}>
        <h3 className="section-title">Steps</h3>
        <ol className="plain-list mono small numbered">
          {c.steps.map((s, i) => (
            <li key={i}>{stepText(s)}</li>
          ))}
        </ol>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <h3 className="section-title">
          <span>Code</span>
          <CopyButton text={c.code} label="Copy code" />
        </h3>
        <Code code={c.code} label={'Generated test ' + c.name} />
      </div>
      <ExportDialog open={exporting} onClose={() => setExporting(false)} repository={repository} candidates={[c]} defaultBranch={repo.data?.defaultBranch ?? null} />
    </article>
  );
}

/** §3.5 */
export function Tests() {
  const repository = useRepoName();
  const tests = useTests(repository);
  const [selected, setSelected] = useState<string | null>(null);
  const [state, setState] = useState('');
  const rows = useMemo(() => (tests.data ?? []).filter((t) => !state || t.state === state), [tests.data, state]);
  const current = rows.find((t) => t.id === selected) ?? rows[0] ?? null;
  return (
    <div className="page">
      <PageHead title="Test candidates" meta={<span>Playwright tests proposed from behaviour Yomorai verified in preview.</span>} />
      {tests.isPending && <SkeletonRows rows={4} label="Loading test candidates" />}
      {tests.error && <ErrorPanel error={tests.error} retry={() => void tests.refetch()} />}
      {tests.data && tests.data.length === 0 && (
        <Empty title="No test candidates">
          <p>Candidates are proposed only from scenarios whose behaviour was verified in preview with no regression on the route. None have been proposed for this repository.</p>
        </Empty>
      )}
      {tests.data && tests.data.length > 0 && (
        <>
          <div className="toolbar">
            <div className="field">
              <label htmlFor="t-state">State</label>
              <select id="t-state" className="select" value={state} onChange={(e) => setState(e.target.value)}>
                <option value="">Any</option>
                {['proposed', 'approved', 'rejected', 'exported', 'invalid'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="split">
            <div className="table-wrap" tabIndex={0}>
              <table className="table">
                <caption className="sr-only">Test candidates</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col" className="hide-sm">
                      Route
                    </th>
                    <th scope="col" className="hide-md">
                      Preserves
                    </th>
                    <th scope="col">Self-check</th>
                    <th scope="col">State</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} aria-selected={current?.id === t.id} data-testid="test-row">
                      <td>
                        <button type="button" className="row-btn" onClick={() => setSelected(t.id)} aria-current={current?.id === t.id}>
                          {t.name}
                        </button>
                      </td>
                      <td className="mono small hide-sm">{t.route}</td>
                      <td className="small hide-md">{t.preservedBehaviour}</td>
                      <td>
                        <span className={'tag ' + (SELF_TONE[t.selfCheck.status] ?? '')}>{t.selfCheck.status.replace(/_/g, ' ')}</span>
                      </td>
                      <td>
                        <span className={'tag ' + STATE_TONE[t.state]}>{t.state}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {current && <Detail key={current.id} c={current} repository={repository} />}
          </div>
        </>
      )}
    </div>
  );
}
