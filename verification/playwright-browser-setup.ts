/**
 * First global setup of every Playwright suite: the run gets a browser scope
 * (browser-scope.ts), and the browsers a test, a fixture or a backend left
 * running when the run ends are killed and fail the run.
 */
import { describeLeaks, openScope } from './browser-scope.ts';

export default async function globalSetup(): Promise<() => Promise<void>> {
  const scope = openScope('playwright');
  return async () => {
    const leaks = scope.close();
    if (leaks.length) throw new Error(describeLeaks(leaks));
  };
}
