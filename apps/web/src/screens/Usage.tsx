import { useState } from 'react';
import { Link } from 'react-router';
import { useUsage } from '../api/queries.ts';
import { BudgetBar, Empty, ErrorPanel, Notice, PageHead, SkeletonRows } from '../components/ui.tsx';
import { num, usd } from '../lib/format.ts';
import { useRepoName, useRights } from '../lib/repo.ts';

const METER: Record<string, { label: string; unit: string }> = {
  browser_seconds: { label: 'Browser time', unit: 's' },
  perf_runner_seconds: { label: 'Performance runner time', unit: 's' },
  model_input_tokens: { label: 'Model input tokens', unit: 'tokens' },
  model_output_tokens: { label: 'Model output tokens', unit: 'tokens' },
  storage_bytes: { label: 'Evidence storage', unit: 'bytes' },
};

const thisMonth = () => new Date().toISOString().slice(0, 7);

/** §3.6 */
export function Usage() {
  const repository = useRepoName();
  const rights = useRights(repository);
  const [month, setMonth] = useState(thisMonth);
  const [sort, setSort] = useState<'cost' | 'pr'>('cost');
  const usage = useUsage(repository, month);
  const u = usage.data;
  const warnings = u?.budgets.filter((b) => b.warning) ?? [];
  const reviews = u ? [...u.byReview].sort((a, b) => (sort === 'cost' ? b.costUsd - a.costUsd : (b.prNumber ?? 0) - (a.prNumber ?? 0))) : [];
  return (
    <div className="page">
      <PageHead
        title="Usage"
        meta={
          u ? (
            <span>
              Prices from the table dated <span className="mono">{u.priceTableDate}</span>. Total this month <span className="mono">{usd(u.totalUsd)}</span>.
            </span>
          ) : null
        }
        actions={
          <>
            <div className="field">
              <label htmlFor="month" className="sr-only">
                Month
              </label>
              <input id="month" type="month" className="input mono" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            </div>
            {rights.settings ? (
              <Link className="btn" to={'/' + repository + '/settings/budgets'}>
                Edit budgets and limits
              </Link>
            ) : (
              <button type="button" className="btn" disabled title={rights.reason}>
                Edit budgets and limits
              </button>
            )}
          </>
        }
      />
      {usage.isPending && <SkeletonRows rows={5} label="Loading usage" />}
      {usage.error && <ErrorPanel error={usage.error} retry={() => void usage.refetch()} />}
      {u && (
        <div className="stack-lg">
          {warnings.length > 0 && (
            <div data-testid="budget-warning">
              <Notice tone="warn" title={warnings.length === 1 ? 'A budget is at 80% or more' : warnings.length + ' budgets are at 80% or more'}>
                {warnings.map((b) => b.label + ': ' + usd(b.committedUsd + b.reservedUsd) + ' of ' + usd(b.limitUsd)).join(' · ')}. Reviews that would exceed a budget are not started.
              </Notice>
            </div>
          )}
          <section aria-labelledby="budgets-h">
            <h2 id="budgets-h" className="section-title">
              <span>Budgets</span>
              <span className="legend">
                <span>
                  <i className="l-committed" />
                  committed
                </span>
                <span>
                  <i className="l-reserved" />
                  reserved
                </span>
                <span>
                  <i className="l-remaining" />
                  remaining
                </span>
              </span>
            </h2>
            {u.budgets.length === 0 ? (
              <p className="muted small" style={{ paddingTop: 12 }}>
                No budget applies: this repository has no configuration.
              </p>
            ) : (
              <ul className="budget-list" style={{ borderTop: 0 }}>
                {u.budgets.map((b) => (
                  <li key={b.scope} className="budget-row" data-testid="budget-row" data-warning={b.warning}>
                    <span className="small">
                      {b.label}
                      {b.warning && (
                        <span className="tag caution" style={{ marginLeft: 8 }}>
                          ≥ 80%
                        </span>
                      )}
                    </span>
                    <BudgetBar
                      committed={b.committedUsd}
                      reserved={b.reservedUsd}
                      limit={b.limitUsd}
                      warning={b.warning}
                      compact
                      label={b.label + ': ' + usd(b.committedUsd) + ' committed, ' + usd(b.reservedUsd) + ' reserved, ' + usd(b.remainingUsd) + ' remaining of ' + usd(b.limitUsd)}
                    />
                    <span className="nums">
                      <span>
                        committed <b>{usd(b.committedUsd)}</b>
                      </span>
                      <span>
                        reserved <b>{usd(b.reservedUsd)}</b>
                      </span>
                      <span>
                        remaining <b>{usd(b.remainingUsd)}</b>
                      </span>
                      <span>
                        of <b>{usd(b.limitUsd)}</b>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="meters-h">
            <h2 id="meters-h" className="section-title">
              Meters
            </h2>
            {u.byMeter.length === 0 ? (
              <Empty title="No usage recorded this month">
                <p>Nothing was metered in {u.month}.</p>
              </Empty>
            ) : (
              <div className="table-wrap" tabIndex={0}>
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Meter</th>
                      <th scope="col">Subject</th>
                      <th scope="col" className="right">
                        Quantity
                      </th>
                      <th scope="col" className="right">
                        Unit price
                      </th>
                      <th scope="col" className="right hide-sm">
                        Price date
                      </th>
                      <th scope="col" className="right">
                        Cost
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {u.byMeter.map((m) => (
                      <tr key={m.meter + m.subject}>
                        <td>{METER[m.meter]?.label ?? m.meter}</td>
                        <td className="mono small">{m.subject}</td>
                        <td className="num">
                          {num(m.quantity)} <span className="muted">{METER[m.meter]?.unit ?? ''}</span>
                        </td>
                        <td className="num">{m.unitPriceUsd.toPrecision(3).replace(/\.?0+e/, 'e')}</td>
                        <td className="num hide-sm">{u.priceTableDate}</td>
                        <td className="num">{usd(m.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={5} className="right">
                        Total
                      </th>
                      <td className="num">
                        <b>{usd(u.totalUsd)}</b>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
          <section aria-labelledby="reviews-h">
            <h2 id="reviews-h" className="section-title">
              Per review
            </h2>
            {reviews.length === 0 ? (
              <p className="muted small" style={{ paddingTop: 12 }}>
                No review used anything this month.
              </p>
            ) : (
              <div className="table-wrap" tabIndex={0}>
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col" aria-sort={sort === 'pr' ? 'descending' : 'none'}>
                        <button type="button" className="th-sort" onClick={() => setSort('pr')}>
                          Pull request {sort === 'pr' ? '↓' : ''}
                        </button>
                      </th>
                      <th scope="col">Review</th>
                      <th scope="col" className="right" aria-sort={sort === 'cost' ? 'descending' : 'none'}>
                        <button type="button" className="th-sort" onClick={() => setSort('cost')}>
                          Cost {sort === 'cost' ? '↓' : ''}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {reviews.map((r) => (
                      <tr key={r.reviewId}>
                        <td className="mono">{r.prNumber !== null ? '#' + r.prNumber : '—'}</td>
                        <td>
                          <Link className="mono small" to={'/' + repository + '/reviews/' + r.reviewId}>
                            {r.reviewId}
                          </Link>
                        </td>
                        <td className="num">{usd(r.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section aria-labelledby="limits-h">
            <h2 id="limits-h" className="section-title">
              Limits per review
            </h2>
            <dl className="kv" style={{ paddingTop: 12 }}>
              <dt>Scenarios</dt>
              <dd className="mono">{u.limits.maxScenarios}</dd>
              <dt>Viewports</dt>
              <dd className="mono">{u.limits.maxViewports}</dd>
              <dt>Performance routes</dt>
              <dd className="mono">{u.limits.maxPerformanceRoutes}</dd>
              <dt>Duration</dt>
              <dd className="mono">{u.limits.maxDurationMinutes} min</dd>
            </dl>
          </section>
        </div>
      )}
    </div>
  );
}
