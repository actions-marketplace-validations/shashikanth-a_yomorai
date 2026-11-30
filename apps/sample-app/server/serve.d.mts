export interface LoggedRequest {
  method: string;
  /** URL pathname, without the query string. */
  path: string;
  /** Query string including the leading "?", or "". */
  query: string;
  /** ISO 8601 arrival time. */
  time: string;
}

export interface StartServerOptions {
  dir: string;
  /** 0 picks a free port. */
  port?: number;
  sha?: string;
  name?: string;
  host?: string;
}

export interface RunningServer {
  url: string;
  port: number;
  sha: string;
  name: string;
  requests(): LoggedRequest[];
  reset(): void;
  close(): Promise<void>;
}

export const DEFAULT_SHA: string;
export const TEST_EMAIL: string;
export const TEST_PASSWORD: string;
export const TEST_MFA_CODE: string;

export function startServer(options: StartServerOptions): Promise<RunningServer>;
