import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from 'agents/workflows';
import { NonRetryableError } from 'cloudflare:workflows';
import { acquire, connect, launch } from '@cloudflare/playwright';
import pixelmatchSource from './generated/pixelmatch.txt';
import axeSource from './generated/axe.min.txt';
import { browserRunProvider } from '@yomorai/adapters-cloudflare';
import type { BrowserProvider } from '@yomorai/core';
import { chooseDerived, precaptureProduction } from '@yomorai/engine';
import { effectiveConfig } from './repo-config.ts';
import type { EngineCoordinator, LedgerPort } from '@yomorai/engine';
import type { Review } from '@yomorai/schemas';
import { publishReviewCheck } from './checks.ts';
import { settingsOf, type Env } from './env.ts';
import { clock, evidenceOf, githubOf, inputsOf, loggerOf, performanceOf, redactedValues, secretsOf, storeOf } from './platform.ts';
import { BROWSER_KEEP_ALIVE_MS, type RepoAgent, type ReviewWorkflowParams } from './repo-agent.ts';
import { loadPrepared, permanentlyFailing, plannedScenarios, prepareReview, probeDeployments, runPreparedBatch, runPreparedPerformance, runPreparedUntil, type EnginePorts, type Prepared } from './review-run.ts';
import { runReviewSteps, type StepRuntime } from './review-steps.ts';
import { browserLimitOf, contextsPerBrowserOf, type SlotAnswer } from './browser-slots.ts';

/**
 * One Workflow instance per review (design D2), started by the repository's
 * agent when the review becomes `running`.
 *
 * Steps (LIFE-013; the orchestration itself is in review-steps.ts):
 *   prepare                 read configuration from the default branch, the pull request,
 *                           its changed files and the head commit's source; store them as
 *                           one object and return only its key
 *   deployments:probe:<n>   are the deployments ready? Between probes the Workflow sleeps
 *                           durably (`deployments:wait:<n>`); no step waits
 *   stage:<name>            one engine stage per step. The engine records each stage, and
 *                           each finished execution and comparison, in the database, so a
 *                           retried step repeats only unfinished work (LIFE-008)
 *   exec:<wave>:<n>         browser work per batch of scenarios, fanned out in parallel; each
 *                           holds one of the repository's browser slots (BROWSER-012)
 *   finish                  release what the review still holds in the ledger, drop the
 *                           prepared input, and show the final state on the check run when
 *                           the review ended without a report
 *
 * Every step sets its own timeout (at most 30 minutes) and retries; permanent failures end the
 * Workflow without retries (LIFE-014). Nothing large is returned from a step: results are in D1
 * and R2 (step results are limited to 1 MiB).
 * https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/
 * https://developers.cloudflare.com/workflows/build/rules-of-workflows/
 */

/** The agent's RPC surface as the workflow uses it. */
interface AgentRpc {
  getReview(reviewId: string): Promise<Review | null>;
  checkpoint: EngineCoordinator['checkpoint'];
  stageStarted: EngineCoordinator['stageStarted'];
  stageFinished: EngineCoordinator['stageFinished'];
  failReview: EngineCoordinator['fail'];
  cancelReview: EngineCoordinator['cancel'];
  authorizePublication: EngineCoordinator['authorizePublication'];
  completeReview: EngineCoordinator['complete'];
  setPartial: EngineCoordinator['setPartial'];
  awaitHumanAuth: EngineCoordinator['awaitHumanAuth'];
  resumeFromHumanAuth(reviewId: string, actor: string): ReturnType<EngineCoordinator['awaitHumanAuth']>;
  acquireBrowser(holder: string): Promise<SlotAnswer>;
  releaseBrowser(holder: string): Promise<void>;
  takeSession(): Promise<string | null>;
  giveSession(sessionId: string): Promise<void>;
  dropSession(sessionId: string): Promise<void>;
}

interface LedgerRpc extends LedgerPort {
  closeReview(reviewId: string): Promise<void>;
}

export class ReviewWorkflow extends AgentWorkflow<RepoAgent, ReviewWorkflowParams, { stage: string }, Env> {
  override async run(event: AgentWorkflowEvent<ReviewWorkflowParams>, step: AgentWorkflowStep): Promise<{ status: string; reason?: string }> {
    const { reviewId, repository, installationId } = event.payload;
    const env = this.env;
    const agent = this.agent as unknown as AgentRpc;
    const ledger = env.LEDGER.get(env.LEDGER.idFromName(installationId)) as unknown as LedgerRpc;
    const logger = loggerOf(env, { component: 'review-workflow', reviewId, repository });
    // An operator self-test review (selftest-review.ts) never reads from or publishes to GitHub.
    const selftest = event.payload.selftest ?? null;
    const github = selftest ? null : githubOf(env, installationId);
    const inputs = inputsOf(env);
    const coordinator: EngineCoordinator = {
      checkpoint: (id) => agent.checkpoint(id),
      stageStarted: (id, stage) => agent.stageStarted(id, stage),
      stageFinished: (id, stage, outcome) => agent.stageFinished(id, stage, outcome),
      fail: (id, failure) => agent.failReview(id, failure),
      cancel: (input) => agent.cancelReview(input),
      authorizePublication: (id, opts) => agent.authorizePublication(id, opts),
      complete: (id, opts) => agent.completeReview(id, opts),
      setPartial: (id) => agent.setPartial(id),
      awaitHumanAuth: (id) => agent.awaitHumanAuth(id),
      resumeFromHumanAuth: (id, actor) => agent.resumeFromHumanAuth(id, actor),
    };

    /**
     * A step's browser: it holds one of the repository's slots, waiting in line for it (BROWSER-012),
     * reconnects a warm session when one is free, and gives slot and session back when the step ends.
     * Steps that need no browser (every record is already there) never take a slot.
     */
    const portsFor = (holder: string): { ports: EnginePorts; done: () => Promise<void> } => {
      let slot = false;
      const remote = browserRunProvider(env.BROWSER, {
        launch: launch as never,
        acquire: acquire as never,
        connect: connect as never,
        sessions: { take: () => agent.takeSession(), give: (id) => agent.giveSession(id), drop: (id) => agent.dropSession(id) },
        axeSource,
        pixelmatchSource,
        keepAliveMs: BROWSER_KEEP_ALIVE_MS,
      });
      const take = async () => {
        if (slot) return;
        for (;;) {
          const answer = await agent.acquireBrowser(holder);
          if (answer.granted) break;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        slot = true;
      };
      const browser: BrowserProvider = {
        name: remote.name,
        execute: async (request) => (await take(), remote.execute(request)),
        diffImages: async (request) => (await take(), remote.diffImages!(request)),
        close: () => remote.close(),
      };
      const ports: EnginePorts = {
        store: storeOf(env),
        blobs: evidenceOf(env),
        secrets: secretsOf(env),
        github,
        browser,
        performance: performanceOf(env),
        coordinator,
        ledger: { reserve: (input) => ledger.reserve(input), settle: (opId, usd) => ledger.settle(opId, usd), releaseAll: (id) => ledger.releaseAll(id) },
        clock,
        logger,
        fetch: (input, init) => fetch(input, init),
        installationId,
        secretValues: redactedValues(env),
        settings: settingsOf(env),
        dashboardUrl: env.DASHBOARD_URL ?? null,
        ai: env.AI ?? null,
        executionPool: contextsPerBrowserOf(env),
        comparePixelsInBrowser: true,
      };
      return {
        ports,
        done: async () => {
          // LIFE-006: no remote browser outlives the step; a healthy session stays warm for the next one.
          await remote.close().catch(() => {});
          if (slot) await agent.releaseBrowser(holder);
        },
      };
    };
    const withPorts = async <T>(holder: string, run: (ports: EnginePorts) => Promise<T>): Promise<T> => {
      const { ports, done } = portsFor(reviewId + ':' + holder);
      try {
        return await permanentlyFailing(() => run(ports), (e) => new NonRetryableError(e.message, e.code));
      } finally {
        await done();
      }
    };
    // AUTHZ-008: a pre-capture instance captures production for the baseline cache and does nothing else.
    if (event.payload.precapture) {
      const pre = event.payload.precapture;
      return step.do('precapture', { retries: { limit: 2, delay: '30 seconds', backoff: 'exponential' }, timeout: '25 minutes' }, async () => {
        if (!github) return { status: 'failed', reason: 'The GitHub App credentials are not set.' };
        const effective = await effectiveConfig(github, storeOf(env), repository);
        if (!effective) return { status: 'skipped', reason: 'no configuration' };
        const r = await withPorts('precapture', (ports) => precaptureProduction(
          { store: ports.store, blobs: ports.blobs, browser: ports.browser, ledger: ports.ledger, clock: ports.clock, fetch: ports.fetch, installationId, secretValues: ports.secretValues },
          { repository, config: effective.config, commit: pre.sha, productionUrl: pre.url, ref: pre.ref, defaultBranch: pre.defaultBranch },
        ));
        await ledger.closeReview(reviewId);
        return { status: r.status, ...('reason' in r ? { reason: r.reason } : {}) };
      });
    }

    const prepared = await step.do('prepare', { retries: { limit: 4, delay: '10 seconds', backoff: 'exponential' }, timeout: '5 minutes' }, async (): Promise<Prepared> => {
      if (selftest) {
        const input = await loadPrepared(inputs, selftest.inputKey).catch(() => null);
        if (!input || input.reviewId !== reviewId) return { ok: false, code: 'stale_review', message: 'The self-test input is missing or belongs to another review.' };
        return { ok: true, inputKey: selftest.inputKey, maxDurationMinutes: input.config.budgets.limits.maxDurationMinutes };
      }
      if (!github) return { ok: false, code: 'invalid_config', message: 'The GitHub App credentials are not set.' };
      const review = await agent.getReview(reviewId);
      if (!review) return { ok: false, code: 'stale_review', message: 'The review no longer exists.' };
      return prepareReview({ github, store: storeOf(env), inputs, logger }, review);
    });

    let outcome: { status: string; reason?: string };
    if (!prepared.ok || (!github && !selftest)) {
      const message = prepared.ok ? 'The GitHub App credentials are not set.' : prepared.message;
      await step.do('fail', { retries: { limit: 4, delay: '5 seconds', backoff: 'exponential' }, timeout: '1 minute' }, async () => {
        await agent.failReview(reviewId, { code: prepared.ok ? 'invalid_config' : prepared.code, message, stage: null });
      });
      outcome = { status: 'failed', reason: message };
    } else {
      const inputKey = prepared.inputKey;
      const startedAt = Date.now();
      const runtime: StepRuntime = {
        do: (name, config, run) => step.do(name, config as never, run as never) as never,
        sleep: (name, ms) => step.sleep(name, ms),
      };
      outcome = await runReviewSteps(runtime, {
        probeDeployments: () => probeDeployments({ github, secrets: secretsOf(env), fetch: (input, init) => fetch(input, init), clock }, inputs, inputKey, startedAt),
        runUntil: (stage) => withPorts('stage:' + stage, (ports) => runPreparedUntil(ports, inputs, inputKey, stage)),
        runPerformance: () => withPorts('stage:measure_performance', (ports) => runPreparedPerformance(ports, inputs, inputKey)),
        planned: () => withPorts('plan', async (ports) => {
          const { scenarios, config } = await plannedScenarios(ports, inputs, inputKey);
          return { scenarios, maxScenarios: config.budgets.limits.maxScenarios, maxDerivedPerRoute: config.budgets.limits.maxDerivedPerRoute };
        }),
        runBatch: (name, scenarios) => withPorts('exec:' + name, (ports) => runPreparedBatch(ports, inputs, inputKey, scenarios, 'batch:' + name)),
        chooseDerived: (planned, found, limits) => chooseDerived(planned, found, limits).run,
        now: () => Date.now(),
        maxParallelBatches: browserLimitOf(env),
      });
    }

    await step.do('finish', { retries: { limit: 4, delay: '5 seconds', backoff: 'exponential' }, timeout: '2 minutes' }, async () => {
      await ledger.closeReview(reviewId);
      if (prepared.ok) await inputs.delete(prepared.inputKey);
      const review = await agent.getReview(reviewId);
      // A finished review was published by the engine. Any other ending is shown as what it is, never as a result (LIFE-007).
      if (github && review && review.state !== 'succeeded' && review.state !== 'running') {
        await publishReviewCheck(github, review, { dashboardUrl: env.DASHBOARD_URL ?? null });
      }
    });
    return outcome;
  }
}
