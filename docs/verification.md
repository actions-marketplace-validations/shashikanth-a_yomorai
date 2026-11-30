# Verification

Yomorai's claims are backed by four kinds of evidence, reported separately
because they say different things. **Tests are evidence, not proof**, and
bounded model checking is not proof of the code either. This page says what
each kind establishes, what it does not, and how to run it.

## Formal models (TLC)

`formal/` holds TLA+ models of the five critical protocols: `approval`,
`execution`, `budget`, `isolation` and `classification`
([formal/README.md](../formal/README.md)). Each is checked by TLC with
`MC.cfg`, which must pass, and `MC_bug.cfg`, which removes the protocol's
safeguard and must produce a counterexample — evidence that the invariants can
fail at all.

| Model | Distinct states (2026-11-30) | Planted bug caught by |
|---|---|---|
| approval | 65 | `ApprovalsOnlyForHead` |
| execution | 160,041 | `AtMostOneLive` |
| budget | 23,900 | `WithinBudget` |
| isolation | 868,608 | `ContextDestroyedOnEnd` |
| classification | 1,056 | `IncomparableNoPerfVerdict` |

**What they establish:** the protocol *designs* keep their invariants in every
reachable state within the stated bounds (for example three commits and three
users for `approval`). **What they do not:** anything about the TypeScript by
themselves; behaviour beyond the bounds; real time; things the models abstract
away (permissions changing after an approval, the 12 real stages represented
by 2, one budget scope instead of three, page scripts inside a browser
context, the CLASS-005 severity thresholds). Each model's assumptions and
limits are listed in `formal/README.md`.

```sh
pnpm tlc          # downloads tla2tools 1.8.0 (checksum-pinned); needs Java 11+
```

## Conformance testing

`verification/model-based/` transcribes each model's `Next` relation as a pure
function and uses fast-check to generate event sequences — duplicates,
reordering, retries, cancellations — that run against both the real
implementation (`Coordinator`, `BudgetLedger`, the gate, the browser executor)
and the transcription, comparing abstract state and invariants after every
step. The approval property runs 10,000 sequences; the isolation tests drive
a real browser and run few sequences. A planted bug must be caught with a
shrunk counterexample.

**What it establishes:** on the generated sequences, the code behaves like
the model. **What it does not:** that the transcription is faithful to the
TLA+ (it is written by hand), or that untried sequences behave.

## Mutation testing

- **Named critical mutations** (`verification/mutations/catalogue.ts`, 11
  entries, such as removing approval validation, allowing a stale publish,
  skipping the budget reservation, removing the production guard, removing
  prompt redaction, skipping the webhook signature check). Each is applied
  alone and the test suite must fail. The last recorded run killed all 11.
- **Stryker** mutation score for `core` (coordinator, budget, classification,
  lifecycle, triggers, stage runner), `security` and the production guard,
  with a break threshold of 70 percent; on CI it runs on `main` only.

```sh
pnpm mutation:critical       # named mutations
pnpm mutation                # Stryker (slow)
```

**What it establishes:** these specific defects would be detected. **What it
does not:** that every defect would.

## Tests

| Project | Location | What |
|---|---|---|
| `unit` | `packages/*/src/**/*.test.ts`, `apps/*/src/**/*.test.ts` | Pure logic |
| `acceptance` | `verification/acceptance/`, `verification/traceability/` | Requirement-level behaviour, including these docs and the GitHub Action |
| `contract` | `verification/contracts/` | Adapters against recorded GitHub, Cloudflare, model-provider and storage shapes; the API contract |
| `property` | `verification/model-based/` | Conformance against the models |
| `integration` | `verification/conformance/` | The Worker's logic over look-alike bindings in Node |
| `security` | `verification/adversarial/` | Secrets never reaching prompts, logs or outputs |
| `e2e` | `verification/e2e/` | Real Chromium against the sample application: browser, CLI, MCP, authentication, performance, and a golden evaluation of every fixture variant |

```sh
pnpm test                               # every project
pnpm exec vitest run --project e2e      # browser end-to-end only (needs Chromium)
```

None of these run inside the Cloudflare Workers runtime or call a live model
provider; see [Status](status.md).

## Requirements registry and status

Every requirement in `openspec/changes/yomorai-v0-0-1/specs/` has a stable id
(146 requirements, 57 critical). `verification/traceability/requirements.yaml`
is generated from the specs and lists, per requirement, which kinds of
evidence it **needs** (`acceptance`, `integration`, `e2e`, `model`,
`property`, `mutation`, `adversarial`; plan in
`verification/traceability/plan.ts`). Tests claim a requirement by carrying
its id in the title, for example `[LIFE-004]`.

Status is never written by hand. `verification/traceability/status.ts`
computes it from CI output — JUnit XML, `tlc.json`, `mutations.json`:

- a test method is satisfied when at least one test of that kind tagged with
  the id passed and none failed or was skipped;
- the `model` method needs the model's `MC.cfg` to pass with the listed
  invariants **and** its `MC_bug.cfg` to produce a counterexample;
- the `mutation` method needs the named mutation killed;
- **verified** = every needed method satisfied; **partially_verified** = some;
  **unverified** = none; **failing** = any failed.

A missing input counts as no evidence, never as a pass. The release gate
passes only when every critical requirement is verified, nothing is failing
and no critical mutation survived. The last committed report
(`verification/reports/verification.md`) shows the gate **BLOCKED**: many
critical requirements are still partially verified or unverified.

```sh
pnpm traceability          # specs, registry and test tags agree
pnpm verify:report         # writes verification/reports/verification.{md,json}
pnpm verify:report --gate  # also exits 1 unless the release gate passes
```

## CI

`.github/workflows/ci.yml` runs typecheck, lint and boundary checks,
traceability, OpenSpec validation, every test project, the browser end-to-end
tests, TLC, the named mutations (and Stryker on `main`), a build, and finally
the verification report from the collected artifacts.
