// Keeps the voice daemon running while VS Code is open: what to do after each health check.
// 'restart' when it stopped answering, 'wait' while setup or an update replaces it, and a single
// warning when it keeps dying (LOOP_COUNT restarts within LOOP_MS), which means something is
// killing it rather than a one-off. Kept free of vscode so it can be tested.

export const LOOP_COUNT = 3;
export const LOOP_MS = 5 * 60000;

export function createWatchdog({ now = Date.now } = {}) {
  const restarts = [];
  let warned = false;
  return {
    check({ healthy, setupRunning = false }) {
      if (healthy) return 'none';
      if (setupRunning) return 'wait';
      const t = now();
      restarts.push(t);
      while (restarts.length && t - restarts[0] > LOOP_MS) restarts.shift();
      if (restarts.length >= LOOP_COUNT && !warned) { warned = true; return 'restart+warn'; }
      return 'restart';
    },
  };
}
