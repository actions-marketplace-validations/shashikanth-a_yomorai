import { AgentWorkflow, type AgentWorkflowEvent, type AgentWorkflowStep } from 'agents/workflows';
import { launch } from '@cloudflare/playwright';
import axeSource from './generated/axe.min.txt';
import { browserRunProvider } from '@yomorai/adapters-cloudflare';
import type { EngineCoordinator, LedgerPort } from '@yomorai/engine';
import type { Review } from '@yomorai/schemas';
import { publishReviewCheck } from './checks.ts';
import { settingsOf, type Env } from './env.ts';
import { clock, evidenceOf, githubOf, inputsOf, loggerOf, performanceOf, redactedValues, secretsOf, storeOf } from './platform.ts';
import type { RepoAgent, ReviewWorkflowParams } from './repo-agent.ts';
import { prepareReview, runPrepared, type EnginePorts, type Prepared } from './review-run.ts';

/**
 * One Workflow instance per review (design D2), started by the repository's
 * agent when the review becomes `running`.
 *
 * Steps:
 *   prepare   read configuration from the default branch, the pull request,
 *             its changed files and the head commit's source; store them as
 *             one object and return only its key
 *   review    run the engine. The engine records each of its twelve stages
 *             in the database as it completes, so when this step is retried
 *             (an isolate was evicted, a provider failed mid-stage) it enters
 *             the engine again and continues at the first unfinished stage
 *             (LIFE-008). Nothing large is returned from a step: results are
 *             in D1 and R2 (step results are limited to 1 MiB)
 *   finish    release what the review still holds in the ledger, drop the
 *             prepared input, and show the final state on the check run when
 *             the review ended without a report
 *
 * Every step sets its own timeout and retries; the defaults are not relied on.
 * https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/
 * https://developers.cloudflare.com/agents/api-reference/run-workflows/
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
    const github = githubOf(env, installationId);
    const inputs = inputsOf(env);
    const coordinator: EngineCoordinator = {
      checkpoint: (id) => agent.checkpoint(id),
      stageStarted: (id, stage) => agent.stageStarted(id, stage),
      stageFinished: (id, stage, outcome) => agent.stageFinished(id, stage, outcome),
      fail: (id, failure) => agent.failReview(id, failure),
      cancel: (input) => agent.cancelReview(input),
      authorizePublication: (id) => agent.authorizePublication(id),
      complete: (id, opts) => agent.completeReview(id, opts),
      setPartial: (id) => agent.setPartial(id),
      awaitHumanAuth: (id) => agent.awaitHumanAuth(id),
      resumeFromHumanAuth: (id, actor) => agent.resumeFromHumanAuth(id, actor),
    };

    const prepared = await step.do('prepare', { retries: { limit: 4, delay: '10 seconds', backoff: 'exponential' }, timeout: '5 minutes' }, async (): Promise<Prepared> => {
      if (!github) return { ok: false, code: 'invalid_config', message: 'The GitHub App credentials are not set.' };
      const review = await agent.getReview(reviewId);
      if (!review) return { ok: false, code: 'stale_review', message: 'The review no longer exists.' };
      return prepareReview({ github, store: storeOf(env), inputs, logger }, review);
    });

    let outcome: { status: string; reason?: string };
    if (!prepared.ok || !github) {
      const message = prepared.ok ? 'The GitHub App credentials are not set.' : prepared.message;
      await step.do('fail', { retries: { limit: 4, delay: '5 seconds', backoff: 'exponential' }, timeout: '1 minute' }, async () => {
        await agent.failReview(reviewId, { code: prepared.ok ? 'invalid_config' : prepared.code, message, stage: null });
      });
      outcome = { status: 'failed', reason: message };
    } else {
      outcome = await step.do(
        'review',
        // The engine enforces the configured duration itself; the step only needs to outlast it.
        { retries: { limit: 5, delay: '20 seconds', backoff: 'exponential' }, timeout: `${prepared.maxDurationMinutes + 10} minutes` },
        async () => {
          const browser = browserRunProvider(env.BROWSER, { launch: launch as never, axeSource, keepAliveMs: 600_000 });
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
          };
          try {
            return await runPrepared(ports, inputs, prepared.inputKey);
          } finally {
            // LIFE-006: whatever happened, no remote browser outlives the step.
            await browser.close().catch(() => {});
          }
        },
      );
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
