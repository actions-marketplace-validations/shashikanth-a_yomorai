// Deliberate violation used by scripts/check-boundaries.test.ts.
import { DurableObject } from 'cloudflare:workers';
import { something } from '@yomorai/adapters-node';
export const x = [DurableObject, something];
