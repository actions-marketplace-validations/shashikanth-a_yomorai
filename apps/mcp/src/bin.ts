#!/usr/bin/env node
/**
 * Entry point. The sources are TypeScript and import workspace packages by
 * their `@yomorai/*` names, which the repository's tsconfig maps to source
 * files. Loading through tsx with that tsconfig makes the command work from
 * any working directory.
 */
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

await tsImport('./main.ts', { parentURL: import.meta.url, tsconfig: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)) });
