/**
 * Global setup of every test project: the run gets a browser scope
 * (browser-scope.ts). At the end of the run every browser a test started and
 * left running is killed, and the run fails, naming them.
 */
import { describeLeaks, openScope } from './browser-scope.ts';

export default function setup(): () => void {
  const scope = openScope('vitest');
  return () => {
    const leaks = scope.close();
    if (leaks.length) throw new Error(describeLeaks(leaks));
  };
}
