import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router';
import { ApiFailure, clearToken, hasToken, onGlobalFailure, request } from './api/client.ts';
import { useMe, useRepo } from './api/queries.ts';
import { CommandPalette } from './components/CommandPalette.tsx';
import { BudgetBar, ErrorPanel } from './components/ui.tsx';
import { usd } from './lib/format.ts';
import { useTheme } from './lib/theme.ts';
import { Audit } from './screens/Audit.tsx';
import { Memory } from './screens/Memory.tsx';
import { EvidenceViewer } from './screens/EvidenceViewer.tsx';
import { Repositories } from './screens/Repositories.tsx';
import { ReviewDetailScreen } from './screens/ReviewDetail.tsx';
import { ReviewList } from './screens/ReviewList.tsx';
import { Settings } from './screens/Settings.tsx';
import { Spend } from './screens/Spend.tsx';
import { Tests } from './screens/Tests.tsx';
import { Usage } from './screens/Usage.tsx';

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const ICONS = {
  repos: icon(
    <>
      <rect x="3" y="3.5" width="14" height="5" rx="1" />
      <rect x="3" y="11.5" width="14" height="5" rx="1" />
    </>,
  ),
  reviews: icon(
    <>
      <rect x="2.5" y="4" width="9" height="12" rx="1" />
      <rect x="8.5" y="4" width="9" height="12" rx="1" />
    </>,
  ),
  tests: icon(
    <>
      <path d="M7 3h6M8 3v5l-4 7.5a1 1 0 0 0 .9 1.5h10.2a1 1 0 0 0 .9-1.5L12 8V3" />
      <path d="M6.5 12.5h7" />
    </>,
  ),
  usage: icon(
    <>
      <path d="M3 16.5h14" />
      <path d="M5.5 13V9M10 13V4.5M14.5 13V7" />
    </>,
  ),
  spend: icon(
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M12.2 7.6c-.4-.7-1.2-1.1-2.2-1.1-1.3 0-2.2.7-2.2 1.6 0 2.2 4.6 1.2 4.6 3.6 0 1-1 1.7-2.4 1.7-1.1 0-2-.5-2.4-1.3M10 5v1.5M10 13.4V15" />
    </>,
  ),
  memory: icon(
    <>
      <path d="M6 3.5h8v13l-4-3-4 3z" />
      <path d="M8.5 8h3" />
    </>,
  ),
  audit: icon(
    <>
      <path d="M5 3.5h10v13H5z" />
      <path d="M7.5 7h5M7.5 10h5M7.5 13h3" />
    </>,
  ),
  settings: icon(
    <>
      <path d="M3 6h9M15 6h2M3 14h2M8 14h9" />
      <circle cx="13.5" cy="6" r="1.6" />
      <circle cx="6.5" cy="14" r="1.6" />
    </>,
  ),
};

function Logo() {
  return (
    <Link to="/" className="logo" aria-label="Yomorai, repositories">
      <img className="mark mark-dark" src="/brand/mark-on-dark.svg" alt="" width="21" height="21" />
      <img className="mark mark-light" src="/brand/mark-on-light.svg" alt="" width="21" height="21" />
      <span className="wordmark">yomorai</span>
    </Link>
  );
}

function SignIn({ failure }: { failure: ApiFailure | null }) {
  return (
    <div className="gate">
      <Logo />
      <h1 className="serif">Sign in to see your reviews.</h1>
      <p className="muted">Yomorai uses your GitHub account, through the GitHub App installed in your organisation, to decide which repositories you can see and what you may approve.</p>
      <div className="btn-row">
        <a className="btn primary" href="/auth/github/login">
          Sign in with GitHub
        </a>
      </div>
      <p className="muted small">
        Running a local server? Open the link it printed, which carries its access token.
        {hasToken() ? ' The token this tab holds was not accepted.' : ''}
      </p>
      {failure && (
        <p className="code mono muted">
          HTTP {failure.status} · {failure.code}
        </p>
      )}
    </div>
  );
}

function SchemaGate({ failure, retry }: { failure: ApiFailure; retry: () => void }) {
  return (
    <div className="gate">
      <Logo />
      <h1 className="serif">The database schema is out of date.</h1>
      <p className="muted">{failure.message}</p>
      <p className="code mono muted">
        HTTP 503 · schema_out_of_date
        {failure.details.current !== undefined ? ' · current ' + String(failure.details.current) + ' · expected ' + String(failure.details.expected) : ''}
      </p>
      <div className="btn-row">
        <button type="button" className="btn" onClick={retry}>
          Retry
        </button>
      </div>
    </div>
  );
}

function HeaderBudget({ repository }: { repository: string }) {
  const repo = useRepo(repository);
  const d = repo.data;
  if (!d || d.monthBudgetUsd === null) return null;
  const warning = d.monthBudgetUsd > 0 && d.monthSpendUsd >= 0.8 * d.monthBudgetUsd;
  const text = usd(d.monthSpendUsd) + ' of ' + usd(d.monthBudgetUsd);
  return (
    <Link to={'/' + repository + '/usage'} className={'top-budget' + (warning ? ' warn' : '')} data-testid="header-budget" title="Spend this month against the repository budget">
      <span className="label">Month</span>
      <BudgetBar committed={d.monthSpendUsd} limit={d.monthBudgetUsd} warning={warning} compact label={'Month spend ' + text} />
      <span className="mono">{text}</span>
      {warning && <span className="tag caution">budget ≥ 80%</span>}
    </Link>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const me = useMe();
  const match = useMatch('/:owner/:repo/*');
  const repository = match ? match.params.owner + '/' + match.params.repo : null;
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const [palette, setPalette] = useState(false);
  const [theme, toggleTheme] = useTheme();
  const repos = me.data?.repositories ?? [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    document.getElementById('main')?.scrollTo?.(0, 0);
  }, [location.pathname]);

  const section = (slug: string, label: string, ico: ReactNode) => (
    <li key={slug}>
      <NavLink to={'/' + repository + '/' + slug} className="rail-link">
        {ico}
        <span>{label}</span>
      </NavLink>
    </li>
  );
  const signOut = async () => {
    try {
      await request('/auth/logout', { method: 'POST' });
    } catch {
      // A local server has no session to end.
    }
    clearToken();
    client.clear();
    window.location.assign('/');
  };

  return (
    <div className="app">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <Logo />
        {repos.length > 0 && (
          <label className="repo-switch">
            <span className="sr-only">Repository</span>
            <select className="select" value={repository ?? ''} onChange={(e) => navigate(e.target.value ? '/' + e.target.value + '/reviews' : '/')}>
              <option value="">All repositories</option>
              {repos.map((r) => (
                <option key={r.repository} value={r.repository}>
                  {r.repository}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="search-btn" onClick={() => setPalette(true)} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K">
          <span className="search-text">Jump to…</span>
          <span className="sr-only">Open the command palette</span>
          <kbd aria-hidden="true">⌘K</kbd>
        </button>
        <div className="top-right">
          {repository && <HeaderBudget repository={repository} />}
          <button type="button" className="icon-btn" onClick={toggleTheme} aria-label={'Switch to ' + (theme === 'night' ? 'paper' : 'night') + ' theme'} title={'Theme: ' + theme}>
            {theme === 'night' ? '☾' : '☼'}
          </button>
          {me.data && (
            <span className="user" title={'Signed in via ' + me.data.via}>
              <span className="user-name mono trunc">{me.data.user.login}</span>
              {me.data.via !== 'local' && (
                <button type="button" className="btn small ghost" onClick={() => void signOut()}>
                  Sign out
                </button>
              )}
            </span>
          )}
        </div>
      </header>
      <nav className="rail" aria-label="Sections">
        <ul>
          <li>
            <NavLink to="/" end className="rail-link">
              {ICONS.repos}
              <span>Repos</span>
            </NavLink>
          </li>
          {repository && (
            <>
              <li className="rail-sep" aria-hidden="true" />
              {section('reviews', 'Reviews', ICONS.reviews)}
              {section('tests', 'Tests', ICONS.tests)}
              {section('usage', 'Usage', ICONS.usage)}
              {section('spend', 'Spend', ICONS.spend)}
              {section('memory', 'Memory', ICONS.memory)}
              {section('audit', 'Audit', ICONS.audit)}
              {section('settings', 'Settings', ICONS.settings)}
            </>
          )}
        </ul>
      </nav>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <CommandPalette open={palette} onClose={() => setPalette(false)} repository={repository} />
    </div>
  );
}

function RepoGuard({ children }: { children: ReactNode }) {
  const match = useMatch('/:owner/:repo/*');
  const repository = match ? match.params.owner + '/' + match.params.repo : '';
  const repo = useRepo(repository);
  if (repo.error) {
    return (
      <div className="page">
        <ErrorPanel error={repo.error} retry={() => void repo.refetch()} title={repo.error instanceof ApiFailure && repo.error.notFound ? 'No such repository, or you cannot see it' : undefined} />
      </div>
    );
  }
  return <>{children}</>;
}

export function App() {
  const me = useMe();
  const client = useQueryClient();
  const [gate, setGate] = useState<ApiFailure | null>(null);
  useEffect(() => onGlobalFailure((failure) => setGate(failure)), []);
  useEffect(() => {
    if (me.data) setGate((g) => (g?.unauthenticated ? null : g));
  }, [me.data]);

  if (gate?.schemaOutOfDate) {
    return (
      <SchemaGate
        failure={gate}
        retry={() => {
          setGate(null);
          void client.invalidateQueries();
        }}
      />
    );
  }
  if (gate?.unauthenticated || (me.error instanceof ApiFailure && me.error.unauthenticated)) return <SignIn failure={gate ?? (me.error as ApiFailure)} />;
  if (me.error && !me.data) {
    return (
      <div className="gate">
        <Logo />
        <ErrorPanel error={me.error} retry={() => void me.refetch()} />
      </div>
    );
  }

  const repo = (el: ReactNode) => <RepoGuard>{el}</RepoGuard>;
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Repositories />} />
        <Route path="/:owner/:repo" element={<Navigate to="reviews" replace />} />
        <Route path="/:owner/:repo/reviews" element={repo(<ReviewList />)} />
        <Route path="/:owner/:repo/reviews/:id" element={repo(<ReviewDetailScreen />)} />
        <Route path="/:owner/:repo/reviews/:id/findings/:fid" element={repo(<EvidenceViewer />)} />
        <Route path="/:owner/:repo/tests" element={repo(<Tests />)} />
        <Route path="/:owner/:repo/usage" element={repo(<Usage />)} />
        <Route path="/:owner/:repo/spend" element={repo(<Spend />)} />
        <Route path="/:owner/:repo/memory" element={repo(<Memory />)} />
        <Route path="/:owner/:repo/audit" element={repo(<Audit />)} />
        <Route path="/:owner/:repo/settings" element={<Navigate to="general" replace />} />
        <Route path="/:owner/:repo/settings/:section" element={repo(<Settings />)} />
        <Route
          path="*"
          element={
            <div className="page">
              <ErrorPanel error={new ApiFailure(404, { code: 'not_found', message: 'This address does not match any screen.' })} />
            </div>
          }
        />
      </Routes>
    </Shell>
  );
}
