# Concepts

This page explains the words a review report uses and the rules behind them.
The rules are quoted from the code: the classification gate is `decide` in
`packages/core/src/classification.ts`, and the check conclusion is `conclude`
in the same file.

## Review

A review compares two deployments of one pull request at one **head commit**:
**production** (the baseline) and **preview** (the pull request's deployment).
A review never changes target: a new push creates a new review and supersedes
the old one, together with its approval. Its life is a state machine
(`packages/core/src/lifecycle.ts`):

```
pending_approval -> queued -> running -> succeeded | failed | budget_exhausted
                      ^  |       ^  |
                      |  v       |  v
           (approval revoked)   awaiting_human_auth
any state that is not final -> cancelled | superseded
```

A review runs through twelve stages, in order: `discover_deployments`,
`analyze_intent`, `plan_scenarios`, `execute_preview`, `execute_production`,
`compare`, `measure_performance`, `describe_visual`, `classify`,
`generate_tests`, `report`, `publish`. A completed stage is never run again,
also after a restart.

## Intent

The **intent record** is what the pull request is understood to change: a
summary, a list of intent items (each with routes and categories it concerns,
or a statement that something must stay unchanged), the affected routes with
their impact (`direct`, `configured`, `speculative`), and an **uncertainty**
level. It is built deterministically from the diff and the route map; a
reasoning model, if configured, can add items. Pull-request text is treated
as data, never as instructions.

Every item records its **source** (`title`, `description`, `diff`, `config`
or `model`) and a **quote**: verbatim text from the pull request that it rests
on. A model cannot claim a source other than `model`, and must supply a quote.
An item whose quote the gate cannot find in the pull request's visible text
(title, description without HTML comments, labels, changed file paths, patch
lines) justifies nothing; see rule 4 below. Without a pull request (a CLI review of two
URLs without `--pr`) the intent is unknown, and nothing can be classified as
an intended change.

## Scenarios

A **scenario** is a sequence of steps (navigate, click, type, assert,
checkpoint, …) on one route at one viewport. Sources: scenarios you configure,
visits to changed and critical routes, and controls, forms and navigation
discovered on the page. Each scenario runs in preview first, then in
production. Production is read-only:

- Requests other than GET, HEAD and OPTIONS to production origins are blocked
  unless listed in `safeRequests`.
- A step that preview showed to send such a request is not run in production;
  production stops before it and the rest of the scenario is **preview-only**.
- Controls whose accessible name contains a word from
  `analysis.destructiveDenylist` (delete, pay, send, …) are never activated in
  production.

Each production checkpoint is captured twice, so differences that occur
between two loads of the same site can be told apart from real changes.

Scenario statuses: `compared` (ran in both), `preview_only`,
`reduced_for_safety`, `precondition_unavailable` (a required seed set or
profile is missing in that environment), `not_authorized`, `skipped_limit`
(left out by `budgets.limits.maxScenarios`), `failed`, `invalid`.

## Evidence

**Evidence** is what was captured: screenshots, DOM and accessibility
snapshots, focus order, axe results, step outcomes, runtime events, resource
timings, Lighthouse results and, if retained, model input and output. Every
item is stored by its SHA-256 hash, written once and checked against its hash
when read. Evidence that could not be captured is an **evidence gap**, never a
pass.

**Evidence completeness** (0 to 1) is the share of the evidence an observation
needs that is present and comparable. Evidence is **complete** when the
observation is not preview-only, completeness is 1, and both environments
contributed evidence.

## Observation and assessment

Every finding has two parts that are kept apart:

- The **observation** is deterministic: what analysis code measured (kind,
  route, viewport, selector, region, facts, evidence ids, whether a
  deterministic failure was observed, a recorded environmental cause, and a
  **severity hint**). No model produces an observation.
- The **assessment** is the AI part: the reasoning model's explanation and the
  visual model's description, with the model and prompt version. It is `null`
  when no model ran or its output was rejected. The visual model has no field
  for a verdict, and an explanation that cites evidence ids not stored for the
  review is discarded.

The reasoning model may **propose** a classification and severity. The gate
**decides**.

## The five classifications

The gate (`decide`) assigns exactly one, checking these rules in order:

| Order | Condition | Classification |
|---|---|---|
| 1 | Evidence is not complete (missing, not comparable, or preview-only) | `inconclusive` |
| 2 | The observation carries a recorded environmental cause (`masked_dynamic`, `data_only` or `self_variance`) | `environmental_difference` |
| 3 | Production is known not to be the pull request's base commit, and the route is not one the change directly affects | `inconclusive` |
| 4 | The model proposed `intended_change` citing an intent item that is accepted (see below) | `intended_change` |
| 5 | A deterministic failure was observed (an interaction stopped working, a broken accessible name, a new runtime error, …) | `confirmed_regression` |
| 6 | No model proposal, or the model said `inconclusive` | `inconclusive` |
| 7 | Otherwise (the model judged it a change that was not intended, or proposed something the evidence does not support) | `unintended_change` |

An intent item is accepted for an observation only when every one of these holds
(the rule that failed is recorded):

- it exists and is not a "must remain unchanged" or "invariant" item;
- it names at least one route or one category (`intent_ref_unscoped`): an item
  naming neither would match every difference;
- the routes and categories it names include the observation's;
- for a **deterministic failure**, it names both the observation's category
  and its route explicitly (`intent_ref_not_explicit_for_failure`);
- its quote occurs verbatim in the pull request text
  (`intent_ref_quote_not_found`); a model-inferred item's quote must be at
  least 12 characters, and without the pull request text no quote can be
  checked, so nothing is accepted;
- it is not model-inferred while the pull request carries instruction-like
  content (`intent_ref_model_item_with_suspicious_content`);
- no "must remain unchanged" or "invariant" item of the same intent names the
  observation's category for its route (`intent_ref_contradicted_by_invariant`).

Consequences:

- A model alone can never produce a `confirmed_regression` or an
  `environmental_difference`. A proposal of `confirmed_regression` without a
  deterministic failure becomes `unintended_change`; a proposal of
  `environmental_difference` without a recorded cause is overridden.
- Missing evidence never yields a negative verdict: it is `inconclusive`.
- A proposal for a different observation, or one citing evidence that is not
  stored, is discarded before the rules run.
- Without a reasoning model, a difference that is neither a deterministic
  failure nor environmental is `inconclusive`.

Every finding records the rules that fixed its outcome in `gate.rules` (for
example `incomplete_evidence`, `intent_ref_accepted`,
`regression_without_deterministic_failure`), next to the proposed and decided
classification and severity.

## Severity

`critical`, `high`, `medium`, `low`, `info`.

1. The analysis gives each observation a **severity hint**.
2. **A model can raise the severity by one step and never lower it.** The
   result is `max(hint, min(hint + 1, proposed))`. Text injected into a pull
   request or a page therefore cannot talk a regression below the failing
   threshold.
3. `intended_change` and `environmental_difference` are always `info`.
4. A `high` or `critical` severity is lowered to `medium` when evidence
   completeness is below `report.minCompletenessForHigh` (default 0.9) or
   confidence is below `report.minConfidenceForHigh` (default 0.7). This is the
   gate's own rule, not the model's. For a `confirmed_regression` or an
   `environmental_difference` only evidence completeness counts: their
   confidence is not the model's to state (below).

**Confidence** is 0.9 for a confirmed regression or an environmental
difference with a recorded cause, whatever the model states: these outcomes
are decided by recorded facts, so a model that agrees but reports a low
confidence cannot lower the severity through rule 4. Otherwise it is the
model's own confidence when the gate agrees with its proposal; at most 0.8 for
an unintended change; otherwise 0.5; and never above 0.5 when evidence is
incomplete. A model's stated confidence is not calibrated; treat it as the
model's own estimate.

## Conclusion

The check conclusion (`conclude`):

- `failure` when a `confirmed_regression` or `unintended_change` is at or
  above `report.failOn` (default `high`);
- otherwise `neutral` when the review is partial or any finding is
  `inconclusive`;
- otherwise `success`.

A partial review is never `success`.

## Partial reviews

A review is **partial** when its results cover less than was planned. The
report lists every reason in `partialReasons`, for example: intent was not
assessed by a model, scenarios did not run in both environments, evidence
could not be captured, scenarios were left out by the scenario limit,
differences were decided without a model assessment, or application files
changed but no scenario could be compared. A review stopped by the budget
ends in `budget_exhausted` and is marked partial.

## Performance

Lighthouse runs for routes with `performance: true`, interleaving production
and preview, `analysis.performance.runs` times each, and compares medians
against the thresholds. A change counts only when it exceeds both
the configured threshold and the larger run-to-run spread of the two sides.
Verdicts: `regression`, `improvement`, `within_noise`, `incomparable`
(differently configured or failed measurements, or a metric no successful run
produced) and `not_measured`. Incomparable data never yields a verdict. INP is
measured only for routes that declare `interactionForInp`.
