import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ScriptedModel } from '@yomorai/ai';
import type { ModelRequest } from '@yomorai/core';

/**
 * A model that answers from a variant's `model.json`.
 *
 * These are authored responses in the shape a reasoning model returns, not
 * recordings of a live model. They make the golden evaluation deterministic:
 * what is under test is the pipeline and the gate, given a plausible model.
 */

interface Rule {
  match: { category?: string; kinds?: string[]; summaryIncludes?: string };
  classification: string;
  intent?: string;
  severity: string;
  confidence: number;
  explanation: string;
}

interface ModelFixture {
  intent: unknown;
  classify: Rule[];
}

const textOf = (r: ModelRequest) =>
  r.messages
    .flatMap((m) => m.content)
    .map((c) => (c.type === 'text' ? c.text : ''))
    .join('\n');

function block(text: string, kind: string): unknown {
  const m = new RegExp('<untrusted-data kind="' + kind + '" boundary="[0-9a-f]+">\\n([\\s\\S]*?)\\n</untrusted-data').exec(text);
  return m ? JSON.parse(m[1]!) : null;
}

export function fixtureModel(variant: string): ScriptedModel {
  const path = fileURLToPath(new URL('../../fixtures/variants/' + variant + '/model.json', import.meta.url));
  const fixture = JSON.parse(readFileSync(path, 'utf8')) as ModelFixture;
  return new ScriptedModel('fixture-reasoning-model', [
    (request) => {
      if (request.system.includes('state what this pull request intends')) return JSON.stringify(fixture.intent);
      const text = textOf(request);
      const intent = block(text, 'stated_intent') as { items: { id: string; statement: string }[] } | null;
      const observations = (block(text, 'observed_differences') ?? []) as { id: string; category: string; kind: string; summary: string; previewEvidence: string[] }[];
      const proposals = observations.map((o) => {
        const rule = fixture.classify.find(
          (r) =>
            (!r.match.category || r.match.category === o.category) &&
            (!r.match.kinds || r.match.kinds.includes(o.kind)) &&
            (!r.match.summaryIncludes || o.summary.toLowerCase().includes(r.match.summaryIncludes.toLowerCase())),
        )!;
        const ref = rule.intent ? (intent?.items.find((i) => i.statement.includes(rule.intent!))?.id ?? null) : null;
        return {
          observationId: o.id,
          classification: rule.classification,
          severity: rule.severity,
          confidence: rule.confidence,
          intentRef: ref,
          explanation: rule.explanation,
          recommendedAction: '',
          evidenceRefs: o.previewEvidence.slice(0, 1),
        };
      });
      return JSON.stringify({ proposals });
    },
  ]);
}
