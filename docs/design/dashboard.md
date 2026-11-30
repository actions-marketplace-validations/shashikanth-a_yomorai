# Yomorai dashboard — design specification

Status: **approved 2026-11-30** (see `docs/gate-approval.md`). Implements DASH-001…DASH-009.

## 1. Principles

1. **Evidence first.** The largest thing on any review screen is evidence, not a chart or a score.
2. **Observed and assessed never mix.** Deterministic observations sit on a neutral surface with a mono label `OBSERVED`; model text sits in a separate, visibly bordered block labelled `AI ASSESSMENT · <model id>` (DOM-004, CLASS-006).
3. **Nothing invented.** Empty is shown as empty; unavailable is shown as unavailable with its reason; partial reviews say "partial" on every screen (DASH-007).
4. **Dense, not busy.** Tables and ruled lists over cards; one signal colour; no decorative charts.
5. **Keyboard complete.** Every action has a key path; a command palette (`⌘K`) reaches every screen.

The dashboard shares tokens with the landing page (`docs/design/landing.md` §3): the `night` surface by default with a `paper` theme, Geist for interface, Geist Mono for evidence, Instrument Serif only for PR titles and intent statements. Classification glyphs and colours are identical in both products.

## 2. Structure

```
┌ top bar: repo switcher · search / ⌘K · budget meter · user ┐
├ left rail (64px, labels on hover/expand)                    │
│ Reviews · Tests · Usage · Spend · Memory · Audit · Settings │
└ content                                                     ┘
```

Routes: `/` (repositories), `/:owner/:repo/reviews`, `/:owner/:repo/reviews/:id`, `/:owner/:repo/reviews/:id/findings/:fid` (evidence viewer), `/:owner/:repo/tests`, `/:owner/:repo/usage`, `/:owner/:repo/spend`, `/:owner/:repo/memory`, `/:owner/:repo/audit`, `/:owner/:repo/settings/*`.

## 3. Screens

### 3.1 Repositories

Ruled list: repository, last review (status glyph, PR, SHA, age), open reviews awaiting approval (count), month spend against budget (thin bar with number). Not-yet-configured repositories show a single `Configure` action. Empty state: three setup steps with links to the docs; no sample rows.

### 3.2 Review list

Table: status · PR number and title (serif) · head SHA (mono, 7 chars, copy on click) · findings by classification (glyph + count, zero counts dimmed) · evidence completeness (%) · cost · age. Filters: status, author, has-regression, awaiting approval. Rows awaiting approval show an inline **Approve `<sha7>`** button for permitted users; the button names the SHA it approves and is disabled, with reason, for everyone else.

### 3.3 Review detail (most important screen, with 3.4)

Three zones:

- **Header band:** PR title, `base ← head` SHAs, preview and production deployments (URL, deployment ID, production-matches-base indicator), state, cost so far. State-specific actions: Approve / Revoke, Cancel, Re-run. A superseded review shows a banner linking to the newer one.
- **Left column (320px): the run.** The stages of the pipeline as a vertical timeline: status glyph, name, duration, attempt count; failed stages expand to error code and message; skipped stages say why. Updates live over WebSocket; a `LIVE` dot shows the connection, and falls back to "updated 12s ago" with polling if it drops. Below the timeline: **Intent** (intended changes, must-stay-unchanged, uncertainty) and **Coverage** (scenarios run, skipped with reason, preview-only steps, evidence gaps).
- **Main column: findings.** Grouped by severity, then category. Each row: classification glyph and label, one-line observation, route and viewport, confidence, evidence completeness, and a 96px evidence thumbnail (diff crop, axe rule, metric delta). Selecting a row opens the evidence viewer in place (split view) or full page. A sticky summary bar shows counts per classification and filters on click.

Partial and inconclusive reviews carry a full-width notice at the top of the findings column stating exactly what is missing.

### 3.4 Evidence viewer (most important screen)

```
┌ finding header: ID · classification · severity · confidence · route · viewport ┐
├──────────────────────────────────────────────┬───────────────────────────────┤
│ STAGE                                        │ INSPECTOR (tabs)              │
│ production | preview                         │ Observed · AI assessment ·    │
│ modes: Side-by-side · Swipe · Onion · Diff   │ DOM · Accessibility · Steps · │
│ synchronised pan/zoom, region outlines       │ Console & network · Perf ·    │
│ region list strip beneath                    │ PR diff · Provenance          │
└──────────────────────────────────────────────┴───────────────────────────────┘
```

- **Stage.** Both captures share one pan/zoom transform. Modes: side-by-side; swipe (draggable divider, also a range input); onion-skin (opacity slider); diff overlay (mask in signal colour, tolerance slider re-thresholds the stored diff). Masked regions are hatched with their reason. Keys: `1–4` modes, `[`/`]` previous/next region, `+`/`-` zoom, `0` fit, `S` swap sides.
- **Observed.** The deterministic facts behind the finding as a ruled list: e.g. "bounding box moved +24px y", "axe rule `color-contrast` new in preview (impact: serious)", "LCP median 1.21s → 1.94s, spread 0.18s, threshold 0.25s".
- **AI assessment.** Bordered block with model ID and prompt version; explanation; recommended action; the evidence IDs it cites as links. If the gate changed the model's proposal, a line states the proposal, the outcome and the rule (e.g. "proposed confirmed_regression → inconclusive: incomplete_evidence").
- **DOM / Accessibility.** Two-pane tree diff with added / removed / changed markers; selecting a node highlights its box on the stage.
- **Steps.** The scenario's steps with per-environment outcome; preview-only steps are marked; blocked production requests are listed with `blocked_by_production_guard`.
- **Console & network.** Normalised events, introduced / resolved / both; ignored events listed separately with the rule that ignored them.
- **Perf.** Per-metric table with every run's value, medians, spread and verdict (`regression`, `improvement`, `within_noise`, `incomparable`, `not_measured`), and the provider that measured it.
- **PR diff.** The hunks of changed files linked to the affected component, labelled `direct` or `speculative`.
- **Provenance.** For each evidence item: hash, verification status (verified / integrity failed / expired), capture time, browser provider and version, deployment ID, scenario and execution IDs. An integrity failure replaces the stage with an explicit failure panel; the finding is shown as unsupported (STORE-002).

Below 900px the inspector moves under the stage and the default mode is Swipe.

### 3.5 Tests

Candidates table: name, route, preserved behaviour, self-check result, state. Detail: preconditions, steps, expected outcome, evidence links, code with syntax highlighting and copy; actions Approve / Reject / Export (file, patch, PR to a new branch). The export dialog states the target branch and that nothing is merged.

### 3.6 Usage

Month selector; budget bar showing committed, reserved and remaining; table of meters (browser seconds, performance-runner seconds, tokens by model, storage) with quantity, unit price, price-table date and cost; per-review table sortable by cost. Warning at 80% of any budget. Budget and limit editing for maintainers.

### 3.6a Spend (BUDGET-008)

Scope toggle (repository · installation) and period picker (a month or a day). The estimate notice and the price table's version and date at the top of every view; when the ledger fails its hash-chain check, a signal notice above it says the totals cannot be verified and every total carries an `unverified` tag. Then the total, the number of ledger entries and the scope; ruled tables by category (models, browsers, performance runner, storage — zero rows dimmed, never omitted), by model, by stage, by day and by month, each with a thin share bar. The review detail carries the same notice and a **Cost** panel under the findings: per-category totals, by model and by stage, and every model call (stage, purpose, model and provider, effort, tokens, latency, status, cached, cost).

### 3.6b Memory (CLASS-014)

Proposed noise masks (description, route · viewport, seen in N of the last M reviews with links, proposed date) with **Accept** / **Dismiss**; entries (kind, description, id, route · viewport, created by and date, renewed by, expiry, state `active` / `expired` / `removed` with who removed it) with **Renew** / **Remove**, filterable by state. One expiry field (1–180 days, default 30) applies to Accept and Renew. Actions are enabled only for maintainers signed in to the dashboard; others see a read-only notice. API errors are shown with their HTTP status and code. The evidence viewer's finding header has **Remember…** (accepted difference or noise mask, expiry, and a statement of the route, viewport and fingerprint it applies to); it is disabled, with the reason `deterministic_failure_not_acceptable`, for deterministic failures. A finding that matched an entry shows the entry id, its creator and its expiry on its row and in the viewer header.

### 3.7 Audit

Append-only table: time, actor, action, target, outcome, reason; filters; chain status indicator ("chain verified to record N" or the position of a break); export.

### 3.8 Settings

Sections: General and triggers · Trust and approval · Production pre-capture · Environments and allowlists · Routes and scenarios · Authentication profiles (secrets write-only: fields show "set on <date>", never values) · Analysis thresholds and masks · Models · Retention · Budgets and limits · API tokens. Production pre-capture (AUTHZ-008) is a deployment setting, not part of the configuration file: a switch, off by default, under the statement that it executes against production before and independently of pull-request approval; turning it on asks for confirmation with the same statement, and the last change names who made it and when. Every form validates against the shared schema and shows the equivalent `yomorai.config` snippet. Read-only users see values with controls disabled.

## 4. States

Every screen specifies loading (skeleton rows, never spinners over content), empty, error (with the error code and a retry), unauthorised, and partial states. Human-assisted authentication shows a blocking banner on the review with the session link, its expiry countdown and who was notified.

## 5. Accessibility

WCAG 2.2 AA; full keyboard operation including the stage; focus never trapped; live stage updates announced politely (`aria-live="polite"`, one message per transition); classification always glyph + text; usable from 375px.

## 6. Acceptance checklist

1. Review detail shows live stage changes within 5 seconds.
2. Every finding shows Observed and AI assessment as separate, labelled blocks.
3. All four stage modes work by pointer and by keyboard, with synchronised zoom.
4. Integrity failure, expired evidence, partial review and empty states each render their specified panel.
5. No screen contains sample data.
6. axe reports no serious or critical violations at 375px and 1440px.
