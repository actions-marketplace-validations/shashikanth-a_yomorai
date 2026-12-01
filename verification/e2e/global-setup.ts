/**
 * Global setup of every test project that serves the sample application:
 * builds each variant once, before any test file starts, into the
 * content-addressed cache (variant-cache.ts). Test files then only read it,
 * so they can run in parallel without ever building at the same time.
 */
import { prebuildVariants } from './variant-cache.ts';

export default async function setup(): Promise<void> {
  await prebuildVariants({ log: (line) => process.stderr.write(line + '\n') });
}
