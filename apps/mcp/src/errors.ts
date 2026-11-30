import { YomoraiError, type ErrorCode } from '@yomorai/schemas';

/** MCP-003: every tool failure is `{ code, message, retryable }` with a stable code. */
export interface ToolErrorBody {
  code: ErrorCode;
  message: string;
  retryable: boolean;
}

export function toolErrorBody(error: unknown): ToolErrorBody {
  if (error instanceof YomoraiError) return { code: error.code, message: error.message, retryable: error.retryable };
  // Details of an unexpected failure stay in the server's log (stderr), not in the tool result.
  return { code: 'internal', message: 'The tool failed unexpectedly.', retryable: false };
}

export const invalidInput = (message: string): YomoraiError => new YomoraiError('invalid_input', message);
