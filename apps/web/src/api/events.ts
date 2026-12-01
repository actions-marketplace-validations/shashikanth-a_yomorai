import type { ReviewEvent } from '@yomorai/schemas';
import { authHeaders } from './client.ts';

/**
 * Review events as a server-sent event stream, read with `fetch` so the
 * bearer token can be sent (an `EventSource` cannot carry a header).
 * Returns the function that closes the stream.
 */
export function subscribeReviewEvents(reviewId: string, handlers: { onEvent: (event: ReviewEvent) => void; onOpen: () => void; onClose: () => void }): () => void {
  const controller = new AbortController();
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    handlers.onClose();
  };
  void (async () => {
    try {
      const response = await fetch('/api/reviews/' + encodeURIComponent(reviewId) + '/events', {
        headers: { accept: 'text/event-stream', ...authHeaders() },
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!response.ok || !response.body) return finish();
      handlers.onOpen();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = frame
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trimStart())
            .join('\n');
          if (!data) continue;
          try {
            handlers.onEvent(JSON.parse(data) as ReviewEvent);
          } catch {
            // A frame that is not JSON is ignored; the next one may be fine.
          }
        }
      }
    } catch {
      // Aborted or dropped: reported through onClose.
    }
    finish();
  })();
  return () => {
    closed = true;
    controller.abort();
  };
}
