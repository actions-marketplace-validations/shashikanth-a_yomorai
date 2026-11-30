import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { backendFromEnv } from './backend.ts';
import { createMcpServer } from './server.ts';

// stdout carries the protocol; anything for a person goes to stderr.
const io = { env: process.env, cwd: process.cwd(), fetch };
if (process.env.YOMORAI_URL && !process.env.YOMORAI_TOKEN) console.error('yomorai-mcp: YOMORAI_URL is set without YOMORAI_TOKEN; using the local backend.');
const backend = backendFromEnv(io);
const server = createMcpServer({ backend, io, onError: (tool, error) => console.error('yomorai-mcp: ' + tool + ' failed:', error instanceof Error ? error.message : error) });
await server.connect(new StdioServerTransport());
console.error('yomorai-mcp: ready (' + backend.mode + ' backend)');
