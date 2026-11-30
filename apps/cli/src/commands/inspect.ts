import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Command } from 'commander';
import { createLocalEngine } from '@yomorai/adapters-node';
import { Classification, Severity, YomoraiError, type AuditInput, type Finding, type Review, type ReviewReport, type TestCandidate } from '@yomorai/schemas';
import { exportReview, verifyExport, type ExportMismatch } from '@yomorai/storage';
import { CliExit, EXIT } from '../io.ts';
import { list, openLocalState, requireReview } from '../local.ts';
import { loadTestGen } from '../optional.ts';
import { abs, assertRepository, dataDirFor, readProject } from '../project.ts';
import { resolveRemote } from '../remote.ts';
import { countByClassification, findingsText, plain, statusText } from '../render.ts';
import type { CommonFlags, Ctx } from './context.ts';

const remoteOptions = (c: Command): Command =>
  c.option('--remote', 'read from the configured deployment instead of the local data directory')
    .option('--url <deployment>', 'deployment URL for --remote')
    .option('--data-dir <dir>', 'local data directory (default: .yomorai/data)')
    .option('--json', 'machine-readable output');

async function withLocal<T>(ctx: Ctx, flags: CommonFlags, fn: (state: Awaited<ReturnType<typeof openLocalState>>) => Promise<T>): Promise<T> {
  const state = await openLocalState(dataDirFor(ctx.io, flags.dataDir));
  try {
    return await fn(state);
  } finally {
    state.close();
  }
}

/* ------------------------------------------------------------------ status */

export function registerStatus(program: Command, ctx: Ctx): void {
  remoteOptions(program.command('status <review-id>').description('Show the state of a review')).action(async (reviewId: string, flags: CommonFlags) => {
    let review: Review;
    let report: ReviewReport | null;
    let findings: Finding[];
    if (flags.remote) {
      const detail = await resolveRemote(ctx.io, flags).getReview(reviewId);
      review = detail.review;
      report = detail.report;
      findings = detail.report?.findings ?? [];
    } else {
      [review, report, findings] = await withLocal(ctx, flags, async (s) => {
        const r = await requireReview(s, reviewId);
        return [r, await s.store.getReport(reviewId), await s.store.listFindings(reviewId)] as const;
      });
    }
    if (flags.json) {
      ctx.out.json({ mode: flags.remote ? 'remote' : 'local', reviewId: review.id, state: review.state, partial: review.partial, conclusion: report?.conclusion ?? null, failure: review.failure, findings: countByClassification(findings), review });
    } else ctx.out.out(statusText(review, report, findings));
  });
}

/* ---------------------------------------------------------------- findings */

function filterOf<T extends string>(value: string | undefined, schema: { safeParse(v: unknown): { success: boolean }; options: readonly T[] }, what: string): T[] | null {
  const items = list(value);
  if (!items) return null;
  for (const i of items) if (!schema.safeParse(i).success) throw new YomoraiError('invalid_input', 'Unknown ' + what + ' "' + i + '". Use: ' + schema.options.join(', ') + '.');
  return items as T[];
}

export function registerFindings(program: Command, ctx: Ctx): void {
  remoteOptions(program.command('findings <review-id>').description('List the findings of a review'))
    .option('--severity <list>', 'only these severities: critical,high,medium,low,info')
    .option('--classification <list>', 'only these classifications, e.g. confirmed_regression,unintended_change')
    .addHelpText('after', '\nWith --json the output is an array that validates against the published Finding schema.')
    .action(async (reviewId: string, flags: CommonFlags & { severity?: string; classification?: string }) => {
      const severities = filterOf(flags.severity, Severity, 'severity');
      const classifications = filterOf(flags.classification, Classification, 'classification');
      const all = flags.remote
        ? await resolveRemote(ctx.io, flags).findings(reviewId)
        : await withLocal(ctx, flags, async (s) => (await requireReview(s, reviewId), s.store.listFindings(reviewId)));
      const findings = all.filter((f) => (!severities || severities.includes(f.severity)) && (!classifications || classifications.includes(f.classification)));
      if (flags.json) ctx.out.json(findings);
      else ctx.out.out(findingsText(findings));
    });
}

/* ---------------------------------------------------------------- evidence */

const mismatchText = (m: ExportMismatch): string => '  ' + (m.path || '(archive)') + ': ' + m.reason + (m.expected ? ' expected ' + m.expected : '') + (m.actual ? ' actual ' + m.actual : '');

export function registerEvidence(program: Command, ctx: Ctx): void {
  const evidence = program.command('evidence').description('Export and verify review evidence');
  remoteOptions(evidence.command('export <review-id>').description('Write a review, its findings and its evidence to one archive, then verify it'))
    .requiredOption('--out <file.tar>', 'archive to write')
    .action(async (reviewId: string, flags: CommonFlags & { out: string }) => {
      const bytes = flags.remote
        ? await resolveRemote(ctx.io, flags).exportReview(reviewId)
        : await withLocal(ctx, flags, (s) => exportReview({ store: s.store, blobs: s.blobs, reviewId }));
      const path = abs(ctx.io, flags.out);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
      // Verify what is on disk, not what was in memory.
      const check = await verifyExport(new Uint8Array(readFileSync(path)));
      const files = check.manifest?.files ?? [];
      const missing = files.filter((f) => f.missing);
      if (flags.json) ctx.out.json({ reviewId, path, bytes: bytes.byteLength, verified: check.ok, files: files.length, missing: missing.map((f) => ({ path: f.path, reason: f.reason ?? null })), mismatches: check.mismatches });
      else {
        ctx.out.out('Wrote ' + path + ' (' + bytes.byteLength + ' bytes, ' + files.length + ' manifest entries).');
        if (missing.length) ctx.out.out(missing.length + ' evidence item(s) are listed but not included: ' + [...new Set(missing.map((f) => f.reason))].join(', ') + '.');
        ctx.out.out(check.ok ? 'Verified: every file matches the hash in the manifest.' : 'Verification FAILED:\n' + check.mismatches.map(mismatchText).join('\n'));
      }
      if (!check.ok) throw new CliExit(EXIT.findings);
    });
  evidence.command('verify <file.tar>').description('Recompute every hash in an exported archive').option('--json', 'machine-readable output').action(async (file: string, flags: { json?: boolean }) => {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(readFileSync(abs(ctx.io, file)));
    } catch {
      throw new YomoraiError('not_found', 'Cannot read ' + abs(ctx.io, file));
    }
    const check = await verifyExport(bytes);
    if (flags.json) ctx.out.json({ path: abs(ctx.io, file), verified: check.ok, reviewId: check.manifest?.reviewId ?? null, mismatches: check.mismatches });
    else ctx.out.out(check.ok ? 'Verified: every file matches the hash in the manifest.' : 'Verification FAILED:\n' + check.mismatches.map(mismatchText).join('\n'));
    if (!check.ok) throw new CliExit(EXIT.findings);
  });
}

/* ------------------------------------------------------------------- tests */

type ExportMode = 'files' | 'patch' | 'pull-request';

export function registerTests(program: Command, ctx: Ctx): void {
  const tests = program.command('tests').description('Generated test candidates');
  remoteOptions(tests.command('generate <review-id>').description('List the test candidates of a review; export the approved ones with --export'))
    .option('--out <dir>', 'directory for exported files', 'tests/yomorai')
    .option('--export <mode>', 'export approved candidates: files, patch or pull-request (pull-request needs --remote)')
    .option('--branch <name>', 'new branch for --export pull-request')
    .action(async (reviewId: string, flags: CommonFlags & { out: string; export?: string; branch?: string }) => {
      const mode = flags.export as ExportMode | undefined;
      if (mode && !['files', 'patch', 'pull-request'].includes(mode)) throw new YomoraiError('invalid_input', '--export takes files, patch or pull-request.');
      let candidates: TestCandidate[] = [];
      let exported: { files: { path: string; content: string }[]; patch: string | null; pullRequest: { number: number; url: string } | null } | null = null;
      const approvedOf = (all: TestCandidate[]) => {
        const approved = all.filter((c) => c.state === 'approved');
        if (approved.length === 0) throw new YomoraiError('invalid_input', 'No approved test candidates to export for review ' + reviewId + '. Candidates are approved by a maintainer in the dashboard.');
        return approved;
      };
      if (flags.remote) {
        const client = resolveRemote(ctx.io, flags);
        const repository = (await client.getReview(reviewId)).review.target.repository;
        candidates = await client.tests(repository, { reviewId });
        if (mode) {
          const r = await client.exportTests(repository, { candidateIds: approvedOf(candidates).map((c) => c.id), mode: mode === 'pull-request' ? 'pull_request' : mode, directory: flags.out, ...(flags.branch ? { branch: flags.branch } : {}) });
          exported = { files: r.files, patch: r.patch, pullRequest: r.pullRequest };
        }
      } else {
        if (mode === 'pull-request') throw new YomoraiError('invalid_input', 'Opening a pull request needs a deployment: add --remote.');
        await withLocal(ctx, flags, async (s) => {
          await requireReview(s, reviewId);
          candidates = await s.store.listTestCandidates({ reviewId });
          if (!mode) return;
          const approved = approvedOf(candidates);
          const { exportCandidates } = await loadTestGen();
          if (!exportCandidates) throw new YomoraiError('invalid_config', 'Exporting test candidates needs the test generator package, which is not available in this installation.');
          const r = (await exportCandidates({ candidates: approved, mode, directory: flags.out, actor: 'local:cli' })) as { files?: { path: string; content: string }[]; patch?: string | null; audit?: AuditInput | null };
          if (r.audit) await s.store.appendAudit(r.audit);
          exported = { files: r.files ?? [], patch: r.patch ?? null, pullRequest: null };
        });
      }
      const written: string[] = [];
      if (exported && mode === 'files') {
        for (const f of exported.files) {
          if (f.path.split(/[\\/]/).includes('..') || /^([A-Za-z]:|[\\/])/.test(f.path)) throw new YomoraiError('invalid_input', 'Refusing to write outside the working directory: ' + f.path);
          const path = abs(ctx.io, f.path.startsWith(flags.out) ? f.path : join(flags.out, f.path));
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, f.content);
          written.push(path);
        }
      }
      if (flags.json) return ctx.out.json({ reviewId, candidates, exported: exported ? { mode, written, patch: exported.patch, pullRequest: exported.pullRequest } : null });
      if (candidates.length === 0) ctx.out.out('No test candidates for review ' + reviewId + '.');
      for (const c of candidates) ctx.out.out([c.state.padEnd(9), c.id, plain(c.route, 40), '- ' + plain(c.name), '(self-check ' + c.selfCheck.status + ')'].join(' '));
      if (exported) {
        if (mode === 'patch' && exported.patch) ctx.out.out(exported.patch);
        for (const w of written) ctx.out.out('Wrote ' + w);
        if (exported.pullRequest) ctx.out.out('Opened pull request #' + exported.pullRequest.number + ': ' + exported.pullRequest.url);
      }
    });
}

/* ----------------------------------------------------------------- approve */

export function registerApprove(program: Command, ctx: Ctx): void {
  remoteOptions(program.command('approve <pr-or-review-id>').description('Approve a review of exactly one commit'))
    .requiredOption('--sha <sha>', 'the head commit being approved')
    .option('--repo <owner/name>', 'repository, when a pull request number is given')
    .action(async (target: string, flags: CommonFlags & { sha: string; repo?: string }) => {
      if (!/^[0-9a-f]{7,40}$/i.test(flags.sha)) throw new YomoraiError('invalid_input', '--sha takes a commit SHA (7 to 40 hexadecimal characters).');
      const isPr = /^\d+$/.test(target);
      let result: { ok: true; reviewId: string; headSha: string } | { ok: false; reason: string; message: string };
      if (flags.remote) {
        const client = resolveRemote(ctx.io, flags);
        let reviewId = target;
        if (isPr) {
          const repository = assertRepository(flags.repo ?? readProject(ctx.io).repository ?? '');
          const page = await client.listReviews(repository, { pr: Number(target) });
          const match = page.items.find((r) => r.state === 'pending_approval' && r.headSha.startsWith(flags.sha.toLowerCase())) ?? page.items.find((r) => r.headSha.startsWith(flags.sha.toLowerCase()));
          if (!match) throw new YomoraiError('not_found', 'No review of ' + repository + '#' + target + ' at ' + flags.sha + ' exists on the deployment.');
          reviewId = match.id;
        }
        result = await client.approve(reviewId, flags.sha);
      } else {
        result = await withLocal(ctx, flags, async (s) => {
          let repository: string;
          let prNumber: number;
          if (isPr) {
            repository = assertRepository(flags.repo ?? readProject(ctx.io).repository ?? '');
            prNumber = Number(target);
          } else {
            const review = await requireReview(s, target);
            repository = review.target.repository;
            prNumber = review.target.prNumber;
          }
          const saved = await s.store.getConfig(repository);
          if (!saved) throw new YomoraiError('not_found', 'No local reviews of ' + repository + ' exist in this data directory.');
          const engine = await createLocalEngine({ repository, config: saved.config, configVersion: saved.version, dataDir: dataDirFor(ctx.io, flags.dataDir) });
          try {
            const current = engine.coordinator.currentReview(prNumber);
            const sha = current && current.target.headSha.startsWith(flags.sha.toLowerCase()) ? current.target.headSha : flags.sha;
            const r = engine.coordinator.approve({ prNumber, sha, actor: 'local:cli', permission: 'admin', channel: 'cli' });
            return r.ok ? { ok: true as const, reviewId: current?.id ?? target, headSha: sha } : { ok: false as const, reason: r.reason, message: r.message };
          } finally {
            await engine.close();
          }
        });
      }
      if (flags.json) ctx.out.json(result);
      else ctx.out.out(result.ok ? 'Approved review ' + result.reviewId + ' at ' + result.headSha + '.' : 'Not approved (' + result.reason + '): ' + result.message);
      if (!result.ok) throw new CliExit(EXIT.config);
    });
}

/* ------------------------------------------------------------------- audit */

export function registerAudit(program: Command, ctx: Ctx): void {
  const audit = program.command('audit').description('The audit log');
  remoteOptions(audit.command('verify').description('Recompute the audit hash chain and report the first break')).action(async (flags: CommonFlags) => {
    const result = flags.remote ? await resolveRemote(ctx.io, flags).auditVerify() : await withLocal(ctx, flags, (s) => s.store.verifyAudit());
    if (flags.json) ctx.out.json(result);
    else ctx.out.out(result.ok ? 'Audit log intact: ' + result.records + ' record(s) verified.' : 'Audit chain BROKEN at record ' + result.brokenAtSeq + ': ' + result.reason);
    if (!result.ok) throw new CliExit(EXIT.findings);
  });
}
