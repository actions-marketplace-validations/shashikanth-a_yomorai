import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Finding, MemoryEntry } from '@yomorai/schemas';
import { isApiFailure, repoPath, sendJson } from '../api/client.ts';
import { keys, useMemory, type MemoryResponse } from '../api/queries.ts';
import { Dialog, Empty, ErrorPanel, Notice, PageHead, SkeletonRows } from '../components/ui.tsx';
import { dateOnly, dateTime } from '../lib/format.ts';
import { useRepoName, useRights, type Rights } from '../lib/repo.ts';

/** CLASS-014 limits, as the server enforces them. */
const DEFAULT_DAYS = 30;
const MAX_DAYS = 180;
const DAY_MS = 86_400_000;

const KIND_LABEL: Record<MemoryEntry['kind'], string> = { accepted_baseline: 'accepted difference', noise_mask: 'noise mask' };

type Entry = MemoryResponse['entries'][number];
type State = 'active' | 'expired' | 'removed';
const stateOf = (e: Entry): State => (e.removedAt ? 'removed' : e.active ? 'active' : 'expired');

const failureText = (e: unknown, fallback: string): string => (isApiFailure(e) ? e.message + ' (HTTP ' + e.status + ' · ' + e.code + ')' : fallback);

/** Why memory controls are disabled for this caller, or '' when they are not. */
const memoryReason = (rights: Rights): string => (rights.settings ? '' : rights.reason || 'Memory is changed only by maintainers signed in to the dashboard.');

function DaysField({ id, value, onChange, disabled }: { id: string; value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const invalid = !Number.isInteger(value) || value < 1 || value > MAX_DAYS;
  return (
    <div className="field">
      <label htmlFor={id}>Expires after (days)</label>
      <input
        id={id}
        type="number"
        className="input mono"
        style={{ width: 120 }}
        min={1}
        max={MAX_DAYS}
        step={1}
        value={Number.isNaN(value) ? '' : value}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={id + '-h'}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <span className="hint" id={id + '-h'}>
        1 to {MAX_DAYS}; {DEFAULT_DAYS} by default. Counted from now.
      </span>
    </div>
  );
}
const validDays = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_DAYS;

/** CLASS-014 §3: maintainer-created noise masks and accepted differences, and proposed masks awaiting a maintainer. */
export function Memory() {
  const repository = useRepoName();
  const rights = useRights(repository);
  const memory = useMemory(repository);
  const client = useQueryClient();
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [show, setShow] = useState<'all' | State>('all');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const reason = memoryReason(rights);
  const can = rights.loaded && rights.settings;
  const base = repoPath(repository) + '/memory';
  const settle = (message: string) => {
    setError(null);
    setDone(message);
    void client.invalidateQueries({ queryKey: keys.memory(repository) });
  };
  const fail = (fallback: string) => (e: unknown) => {
    setDone(null);
    setError(failureText(e, fallback));
    void client.invalidateQueries({ queryKey: keys.memory(repository) });
  };
  const accept = useMutation({
    mutationFn: (candidateId: string) => sendJson<MemoryEntry>('POST', base, { candidateId, days }),
    onSuccess: (e) => settle('Accepted as noise mask ' + e.id + ', expiring ' + dateTime(e.expiresAt) + '.'),
    onError: fail('The proposal could not be accepted.'),
  });
  const dismiss = useMutation({
    mutationFn: (candidateId: string) => sendJson<{ ok: true }>('POST', base + '/candidates/' + encodeURIComponent(candidateId) + '/dismiss'),
    onSuccess: (_r, id) => settle('Dismissed proposal ' + id + '. It applies to nothing and is not proposed again.'),
    onError: fail('The proposal could not be dismissed.'),
  });
  const renew = useMutation({
    mutationFn: (id: string) => sendJson<MemoryEntry>('POST', base + '/' + encodeURIComponent(id) + '/renew', { days }),
    onSuccess: (e) => settle('Renewed ' + e.id + ' until ' + dateTime(e.expiresAt) + '.'),
    onError: fail('The entry could not be renewed.'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => sendJson<MemoryEntry>('DELETE', base + '/' + encodeURIComponent(id)),
    onSuccess: (e) => settle('Removed ' + e.id + '. It no longer applies.'),
    onError: fail('The entry could not be removed.'),
  });
  const busy = accept.isPending || dismiss.isPending || renew.isPending || remove.isPending;
  const m = memory.data;
  const entries = m ? m.entries.filter((e) => show === 'all' || stateOf(e) === show) : [];
  const count = (s: State) => m?.entries.filter((e) => stateOf(e) === s).length ?? 0;

  return (
    <div className="page">
      <PageHead
        title="Memory"
        meta={
          <span>
            Noise masks and accepted differences this repository remembers. Each applies only to the route, viewport and finding fingerprint it names, expires, and is created, renewed or removed only
            by a maintainer. Every change is in the audit log.
          </span>
        }
      />
      <div className="stack-lg">
        <Notice title="Matches are shown, never hidden">
          An observation that matches an active entry is reported as an environmental difference with cause <span className="mono">masked dynamic</span>, naming the entry, who created it and when it
          expires. Nothing is learned automatically: proposals apply to no review until a maintainer accepts them. Deterministic failures (page errors, failed interactions, accessibility violations)
          cannot be remembered.
        </Notice>
        {rights.loaded && !can && (
          <div data-testid="memory-read-only">
            <Notice title="Read only">{reason} Entries are shown; every control that changes them is disabled, and the server refuses changes from you.</Notice>
          </div>
        )}
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <DaysField id="mem-days" value={days} onChange={setDays} disabled={!can} />
        </div>
        {error && (
          <p className="err mem-error" role="alert" data-testid="memory-error">
            {error}
          </p>
        )}
        {done && (
          <p className="small mem-error" role="status" data-testid="memory-done">
            {done}
          </p>
        )}
        {memory.isPending && <SkeletonRows rows={4} label="Loading memory" />}
        {memory.error && <ErrorPanel error={memory.error} retry={() => void memory.refetch()} />}
        {m && (
          <>
            <section aria-labelledby="cand-h">
              <h2 id="cand-h" className="section-title">
                <span>Proposed noise masks</span>
                <span className="mono">{m.candidates.length}</span>
              </h2>
              {m.candidates.length === 0 ? (
                <p className="muted small spend-empty">No proposals. A region is proposed when it varied by itself in most recent reviews of a route and viewport.</p>
              ) : (
                <div className="table-wrap" tabIndex={0} role="region" aria-label="Proposed noise masks">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Proposal</th>
                        <th scope="col">Route · viewport</th>
                        <th scope="col">Seen in</th>
                        <th scope="col" className="hide-sm">
                          Proposed
                        </th>
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.candidates.map((c) => (
                        <tr key={c.id} data-testid="candidate-row" data-candidate={c.id}>
                          <td>
                            <span className="mem-desc">
                              <span>{c.description}</span>
                              <span className="mono small muted">{c.id}</span>
                            </span>
                          </td>
                          <td className="mono small">
                            {c.route} · {c.viewport}
                          </td>
                          <td className="small">
                            {c.seenIn} of the last {c.outOf} reviews
                            {c.reviewIds.length > 0 && (
                              <span className="muted">
                                {' '}
                                (
                                {c.reviewIds.slice(0, 3).map((id, i) => (
                                  <span key={id}>
                                    {i > 0 ? ', ' : ''}
                                    <Link className="mono" to={'/' + repository + '/reviews/' + id}>
                                      {id}
                                    </Link>
                                  </span>
                                ))}
                                {c.reviewIds.length > 3 ? ', …' : ''})
                              </span>
                            )}
                          </td>
                          <td className="mono small hide-sm">{dateOnly(c.proposedAt)}</td>
                          <td>
                            <span className="mem-actions">
                              <button
                                type="button"
                                className="btn small primary"
                                disabled={!can || busy || !validDays(days)}
                                title={reason || 'Accept as a noise mask expiring in ' + days + ' days'}
                                onClick={() => accept.mutate(c.id)}
                              >
                                Accept
                              </button>
                              <button type="button" className="btn small" disabled={!can || busy} title={reason || 'Dismiss this proposal'} onClick={() => dismiss.mutate(c.id)}>
                                Dismiss
                              </button>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section aria-labelledby="entries-h">
              <h2 id="entries-h" className="section-title">
                <span>Entries</span>
                <span className="mono">{m.entries.length}</span>
              </h2>
              {m.entries.length === 0 ? (
                <Empty title="Nothing remembered">
                  <p>Remember a finding from its evidence viewer, or accept a proposed noise mask above.</p>
                </Empty>
              ) : (
                <>
                  <div className="seg" role="radiogroup" aria-label="Show entries" style={{ margin: '12px 0' }}>
                    {(['all', 'active', 'expired', 'removed'] as const).map((s) => (
                      <button key={s} type="button" role="radio" aria-checked={show === s} onClick={() => setShow(s)}>
                        {s === 'all' ? 'All ' + m.entries.length : s.charAt(0).toUpperCase() + s.slice(1) + ' ' + count(s)}
                      </button>
                    ))}
                  </div>
                  <div className="table-wrap" tabIndex={0} role="region" aria-label="Memory entries">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">Entry</th>
                          <th scope="col">Route · viewport</th>
                          <th scope="col">Created</th>
                          <th scope="col">Expires</th>
                          <th scope="col">State</th>
                          <th scope="col">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries.map((e) => {
                          const st = stateOf(e);
                          return (
                            <tr key={e.id} data-testid="memory-row" data-entry={e.id} data-state={st}>
                              <td>
                                <span className="mem-desc">
                                  <span>
                                    <span className="tag">{KIND_LABEL[e.kind]}</span> {e.description}
                                  </span>
                                  <span className="mono small muted">
                                    {e.id}
                                    {e.fromCandidate ? ' · from proposal ' + e.fromCandidate : ''}
                                  </span>
                                </span>
                              </td>
                              <td className="mono small">
                                {e.route} · {e.viewport}
                              </td>
                              <td className="small">
                                <span className="mono">{e.createdBy}</span> <span className="muted">{dateOnly(e.createdAt)}</span>
                                {e.renewedBy && (
                                  <div className="muted">
                                    renewed by <span className="mono">{e.renewedBy}</span> {e.renewedAt ? dateOnly(e.renewedAt) : ''}
                                  </div>
                                )}
                              </td>
                              <td className="mono small" title={dateTime(e.expiresAt)}>
                                {dateOnly(e.expiresAt)}
                              </td>
                              <td className="mem-state">
                                <span className={'tag' + (st === 'active' ? ' intended' : st === 'expired' ? ' caution' : '')}>{st}</span>
                                {st === 'removed' && e.removedBy && (
                                  <div className="small muted">
                                    by <span className="mono">{e.removedBy}</span> {e.removedAt ? dateOnly(e.removedAt) : ''}
                                  </div>
                                )}
                              </td>
                              <td>
                                {st !== 'removed' && (
                                  <span className="mem-actions">
                                    <button
                                      type="button"
                                      className="btn small"
                                      disabled={!can || busy || !validDays(days)}
                                      title={reason || 'Renew for ' + days + ' days from now'}
                                      onClick={() => renew.mutate(e.id)}
                                      aria-label={'Renew ' + e.id}
                                    >
                                      Renew
                                    </button>
                                    <button
                                      type="button"
                                      className="btn small danger"
                                      disabled={!can || busy}
                                      title={reason || 'Stop applying this entry'}
                                      onClick={() => remove.mutate(e.id)}
                                      aria-label={'Remove ' + e.id}
                                    >
                                      Remove
                                    </button>
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/** CLASS-014: the memory entry a finding matched, shown on the finding with who created it and when it expires. */
export function MemoryMatch({ finding, repository }: { finding: Finding; repository: string }) {
  if (!finding.memory) return null;
  const m = finding.memory;
  return (
    <p className="mem-match" data-testid="finding-memory">
      <span className="label">Matched memory</span>
      <Link className="mono" to={'/' + repository + '/memory'}>
        {m.id}
      </Link>
      <span>
        created by <span className="mono">{m.createdBy}</span>
      </span>
      <span>
        expires <span className="mono">{dateOnly(m.expiresAt)}</span>
      </span>
      {finding.environmentalCause && <span className="tag">cause {finding.environmentalCause.replace(/_/g, ' ')}</span>}
    </p>
  );
}

/** CLASS-014: a maintainer remembers one finding as an accepted difference or a noise mask. */
export function RememberFinding({ finding, repository, reviewId }: { finding: Finding; repository: string; reviewId: string }) {
  const rights = useRights(repository);
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<MemoryEntry['kind']>('accepted_baseline');
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<MemoryEntry | null>(null);
  const deterministic = finding.observation.deterministicFailure;
  const reason = deterministic ? 'A deterministic failure cannot be remembered (deterministic_failure_not_acceptable).' : memoryReason(rights);
  const remember = useMutation({
    mutationFn: () => sendJson<MemoryEntry>('POST', repoPath(repository) + '/memory', { reviewId, findingId: finding.id, kind, days }),
    onSuccess: (e) => {
      setError(null);
      setCreated(e);
      void client.invalidateQueries({ queryKey: keys.memory(repository) });
    },
    onError: (e) => setError(failureText(e, 'The finding could not be remembered.')),
  });
  const close = () => {
    setOpen(false);
    setError(null);
    setCreated(null);
  };
  const expires = validDays(days) ? dateOnly(new Date(Date.now() + days * DAY_MS).toISOString()) : '—';
  return (
    <div className="remember">
      <button
        type="button"
        className="btn small"
        disabled={!rights.loaded || !!reason}
        title={reason || 'Remember this finding as an accepted difference or a noise mask'}
        onClick={() => {
          setCreated(null);
          setError(null);
          setOpen(true);
        }}
      >
        Remember…
      </button>
      {rights.loaded && reason && (
        <p className="why" data-testid="remember-why">
          {reason}
        </p>
      )}
      <Dialog
        open={open}
        onClose={close}
        title={'Remember ' + finding.id}
        footer={
          created ? (
            <button type="button" className="btn primary" onClick={close}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={close}>
                Cancel
              </button>
              <button type="button" className="btn primary" disabled={remember.isPending || !validDays(days)} onClick={() => remember.mutate()}>
                Remember
              </button>
            </>
          )
        }
      >
        {created ? (
          <div data-testid="remember-result" role="status">
            <p>
              Remembered as <span className="mono">{created.id}</span> ({KIND_LABEL[created.kind]}), created by <span className="mono">{created.createdBy}</span>, expiring{' '}
              {dateTime(created.expiresAt)}.
            </p>
            <p className="small muted">
              It applies to later reviews only. <Link to={'/' + repository + '/memory'}>Open Memory</Link> to renew or remove it.
            </p>
          </div>
        ) : (
          <>
            <fieldset className="radio-list">
              <legend className="field-label" style={{ marginBottom: 8 }}>
                Remember as
              </legend>
              <label>
                <input type="radio" name="mem-kind" checked={kind === 'accepted_baseline'} onChange={() => setKind('accepted_baseline')} />
                <span>Accepted difference</span>
                <span className="hint">This difference is expected for now; later reviews report it as environmental instead of a change.</span>
              </label>
              <label>
                <input type="radio" name="mem-kind" checked={kind === 'noise_mask'} onChange={() => setKind('noise_mask')} />
                <span>Noise mask</span>
                <span className="hint">This region varies by itself (a clock, a carousel); later reviews report it as environmental.</span>
              </label>
            </fieldset>
            <DaysField id="remember-days" value={days} onChange={setDays} />
            <p className="small" data-testid="remember-scope">
              Applies only to <span className="mono">{finding.route}</span> at <span className="mono">{finding.viewport}</span> and this finding&apos;s fingerprint ({finding.category}{' '}
              {finding.observation.kind.replace(/_/g, ' ')}), until <span className="mono">{expires}</span>. Matches are shown on findings with the entry id, never hidden. The change is recorded in
              the audit log.
            </p>
            {error && (
              <p className="err" role="alert" data-testid="remember-error">
                {error}
              </p>
            )}
          </>
        )}
      </Dialog>
    </div>
  );
}
