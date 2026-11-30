import type { Io, Output } from '../io.ts';

export interface Ctx {
  io: Io;
  out: Output;
}

export interface RemoteFlags {
  remote?: boolean;
  url?: string;
  token?: string;
}

export interface CommonFlags extends RemoteFlags {
  json?: boolean;
  dataDir?: string;
}
