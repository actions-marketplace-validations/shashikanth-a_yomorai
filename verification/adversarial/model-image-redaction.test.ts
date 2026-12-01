import { describe, expect, it } from 'vitest';
import { ScriptedModel } from '@yomorai/ai';
import { redPixels, reviewWithToken, TOKEN } from '../contracts/image-redaction-harness.ts';

/** MODEL-008 (critical): a secret rendered on a page never reaches a vision model, in text or in pixels. */

const describeEverything = (r: { messages: { content: { type: string; text?: string }[] }[] }) => {
  const text = r.messages
    .flatMap((m) => m.content)
    .map((c) => c.text ?? '')
    .join('\n');
  const ids = [...text.matchAll(/Observation (O-\d+)/g)].map((m) => m[1]!);
  const refs = [...text.matchAll(/"(ev_[0-9a-z]+)"/g)].map((m) => m[1]!);
  return JSON.stringify({
    descriptions: ids.map((id) => ({
      observationId: id,
      description: 'A banner appears.',
      location: 'top',
      component: null,
      severityEstimate: 'low',
      confidence: 0.6,
      evidenceRefs: refs.slice(0, 1),
    })),
  });
};

describe('screenshots redacted before vision calls (adversarial)', () => {
  it('[MODEL-008] the pixels of an element whose text holds a token are filled before the call; the model never receives them', async () => {
    const vision = new ScriptedModel('vision', [describeEverything]);
    const outcome = await reviewWithToken(vision);
    expect(outcome.status, outcome.reason).toBe('succeeded');
    expect(vision.requests.length).toBeGreaterThan(0);
    const images = vision.requests.flatMap((r) => r.messages.flatMap((m) => m.content.filter((c) => c.type === 'image')));
    expect(images.length).toBeGreaterThan(0);
    for (const img of images) expect(redPixels((img as { data: Uint8Array }).data)).toBe(0);
    expect(vision.sentText()).not.toContain(TOKEN);
  });

  it('[MODEL-008, VISUAL-008] an image whose sensitive regions cannot be determined is not sent: image_not_redactable, reported as a note that does not change the verdict', async () => {
    const vision = new ScriptedModel('vision', [describeEverything]);
    const outcome = await reviewWithToken(vision, { truncatedDom: true });
    expect(outcome.status, outcome.reason).toBe('succeeded');
    expect(vision.requests).toHaveLength(0);
    // VISUAL-008: the description is enrichment only, so what it could not do is a note, not a partial reason.
    expect((outcome.report!.notes ?? []).join(' ')).toContain('image_not_redactable');
    expect(outcome.report!.partialReasons.join(' ')).not.toContain('image_not_redactable');
  });
});
