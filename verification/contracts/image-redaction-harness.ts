/**
 * A review whose pages render a secret token (MODEL-008). The token's element is drawn in pure red, a
 * colour nothing else on the page uses, right beside a visual difference, so any crop sent for visual
 * description would include it unless it is filled first.
 */
import { decodePng, encodePng } from '@yomorai/analysis-visual';
import { ManualClock, SequentialIds, type BrowserProvider, type ExecutionRequest, type ExecutionResult, type ModelProvider } from '@yomorai/core';
import { RepoConfig, type DomNode, type DomSnapshot, type PullRequestInfo } from '@yomorai/schemas';
import { createLocalEngine } from '../../packages/adapters-node/src/local.ts';

export const TOKEN = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const W = 400;
const H = 300;
const TOKEN_BOX = { x: 20, y: 40, width: 160, height: 24 };
const CHANGED_BOX = { x: 200, y: 40, width: 120, height: 60 };

function screenshot(environment: string): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inToken = x >= TOKEN_BOX.x && x < TOKEN_BOX.x + TOKEN_BOX.width && y >= TOKEN_BOX.y && y < TOKEN_BOX.y + TOKEN_BOX.height;
      const inChange = environment === 'preview' && x >= CHANGED_BOX.x && x < CHANGED_BOX.x + CHANGED_BOX.width && y >= CHANGED_BOX.y && y < CHANGED_BOX.y + CHANGED_BOX.height;
      data.set(inToken ? [255, 0, 0, 255] : inChange ? [20, 120, 220, 255] : [240, 240, 240, 255], i);
    }
  }
  return encodePng({ width: W, height: H, data });
}

const node = (id: number, parent: number | null, tag: string, extra: Partial<DomNode>): DomNode => ({
  id,
  parent,
  depth: parent === null ? 0 : 1,
  tag,
  attrs: {},
  text: '',
  box: { x: 0, y: 0, width: W, height: H },
  visible: true,
  interactive: false,
  role: null,
  name: null,
  styles: {},
  path: 'html>' + tag + ':' + id,
  ...extra,
});

function dom(environment: string, truncated: boolean): DomSnapshot {
  return {
    url: 'http://x/',
    title: 'Account',
    viewport: { width: W, height: H },
    document: { width: W, height: H },
    truncated,
    nodes: [
      node(0, null, 'body', {}),
      node(1, 0, 'code', { text: 'Your token: ' + TOKEN, box: TOKEN_BOX }),
      ...(environment === 'preview' ? [node(2, 0, 'div', { attrs: { class: 'banner' }, box: CHANGED_BOX, text: 'New' })] : []),
    ],
  };
}

export function tokenBrowser(opts: { truncatedDom?: boolean } = {}): BrowserProvider {
  return {
    name: 'scripted',
    async execute(req: ExecutionRequest): Promise<ExecutionResult> {
      return {
        executionId: req.executionId,
        environment: req.environment,
        scenarioId: req.scenario.id,
        browserProvider: 'scripted',
        browserVersion: '131.0',
        startedAt: '2026-11-30T10:00:00.000Z',
        endedAt: '2026-11-30T10:00:01.000Z',
        steps: {
          steps: req.scenario.steps.map((s, index) => ({ index, action: s.action, outcome: 'succeeded' as const, url: req.baseUrl + '/', dialogOpen: false, durationMs: 1 })),
          completed: true,
          stoppedBefore: null,
        },
        checkpoints: [
          {
            name: 'final',
            afterStep: req.scenario.steps.length - 1,
            screenshot: screenshot(req.environment),
            dom: dom(req.environment, opts.truncatedDom === true),
            axTree: { nodes: [] },
            focusOrder: null,
            axe: null,
            missing: [],
          },
        ],
        runtime: [],
        resources: { entries: [] },
        blocked: [],
        firstGuardedStep: null,
        authChallenge: null,
        browserSeconds: 1,
        capture: req.capture ?? 'full',
      };
    },
    async close() {},
  };
}

/** Run a review with `visual` as the vision model; returns its outcome. */
export async function reviewWithToken(visual: ModelProvider, opts: { truncatedDom?: boolean; prices?: Record<string, { inputPerMTok: number; outputPerMTok: number }> } = {}) {
  const config = RepoConfig.parse({
    version: 1,
    environments: {
      production: { origins: ['https://app.example.com'], discovery: [{ type: 'static', url: 'https://app.example.com' }] },
      preview: { origins: ['https://preview.example.com'], discovery: [{ type: 'static', url: 'https://preview.example.com' }] },
    },
    routes: { framework: 'none', discover: [], include: [{ path: '/account', critical: true }] },
    defaultViewports: ['desktop-1440'],
    viewports: {},
    analysis: { visual: { dynamicDetectors: false } },
    cache: { productionTtlMinutes: 0 },
    ...(opts.prices ? { budgets: { prices: { date: '2026-12-01', browserHourUsd: 0.09, perfRunnerHourUsd: 0.25, storageGbMonthUsd: 0.015, models: opts.prices } } } : {}),
  });
  const engine = await createLocalEngine({
    repository: 'acme/shop',
    config,
    configVersion: 'test',
    browser: tokenBrowser(opts),
    models: { visual },
    clock: new ManualClock(),
    ids: new SequentialIds(),
    actor: 'local:test',
  });
  const pr: PullRequestInfo = {
    repository: 'acme/shop',
    number: 2,
    title: 'Account banner',
    body: 'Adds a banner.',
    labels: [],
    author: 'dev-ada',
    baseRef: 'main',
    baseSha: 'a'.repeat(40),
    headSha: 'b'.repeat(40),
    isFork: false,
    isDraft: false,
    files: [],
  };
  const outcome = await engine.review({
    pr,
    deployments: {
      production: { environment: 'production', url: 'https://app.example.com', provider: 'static', deploymentId: 'p', sha: 'a'.repeat(40), source: 'test', readyAt: null },
      preview: { environment: 'preview', url: 'https://preview.example.com', provider: 'static', deploymentId: 'v', sha: 'b'.repeat(40), source: 'test', readyAt: null },
    },
    only: { categories: ['visual'] },
  });
  await engine.close();
  return outcome;
}

/** Pixels of pure red (the token's colour) in a PNG. */
export function redPixels(png: Uint8Array): number {
  const r = decodePng(png);
  let n = 0;
  for (let i = 0; i < r.data.length; i += 4) if (r.data[i] === 255 && r.data[i + 1] === 0 && r.data[i + 2] === 0) n++;
  return n;
}
