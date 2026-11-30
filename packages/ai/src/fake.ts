import type { ModelCapabilities, ModelProvider, ModelRequest, ModelResponse } from '@yomorai/core';

/**
 * A scripted model for tests and for replaying recorded responses in CI
 * (the golden-fixture evaluation). It records every request it receives so
 * tests can assert on exactly what would have left the engine.
 */
export class ScriptedModel implements ModelProvider {
  readonly provider = 'scripted';
  readonly requests: ModelRequest[] = [];
  private queue: (string | ((request: ModelRequest) => string | Promise<string>) | Error)[];

  constructor(
    readonly model: string,
    replies: (string | ((request: ModelRequest) => string | Promise<string>) | Error)[] = [],
    private readonly capabilities: Partial<ModelCapabilities> = {},
  ) {
    this.queue = [...replies];
  }

  enqueue(...replies: (string | ((request: ModelRequest) => string | Promise<string>) | Error)[]): void {
    this.queue.push(...replies);
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(request);
    const next = this.queue.length > 1 ? this.queue.shift()! : this.queue[0];
    if (next === undefined) throw new Error('ScriptedModel has no reply queued');
    if (next instanceof Error) throw next;
    const text = typeof next === 'function' ? await next(request) : next;
    const chars = request.system.length + request.messages.reduce((n, m) => n + m.content.reduce((k, c) => k + (c.type === 'text' ? c.text.length : 0), 0), 0);
    return { text, model: this.model, usage: { inputTokens: Math.ceil(chars / 4), outputTokens: Math.ceil(text.length / 4) } };
  }

  async probe(): Promise<ModelCapabilities> {
    return { reachable: true, modelFound: true, imageInput: true, jsonOutput: true, detail: '', ...this.capabilities };
  }

  /** All text that was sent, concatenated; for privacy assertions. */
  sentText(): string {
    return this.requests.map((r) => r.system + '\n' + r.messages.map((m) => m.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n')).join('\n')).join('\n');
  }
}
