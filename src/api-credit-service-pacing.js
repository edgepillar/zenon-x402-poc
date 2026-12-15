import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { MAX_REQUEST_STARTS_PER_WINDOW, REQUEST_START_WINDOW_MS } from './service-credit-http.js';

const now = performance.now.bind(performance);
const NativePromise = Promise;

// One serial owner. A confirmed response follows its provider start, so
// measuring from completions covers both slow replies and caller pauses.
export function createApiCreditServicePacing() {
  const completions = [];
  let lastTime = 0, stopped = false, cancel = null;

  function time() {
    let value;
    try { value = now(); } catch { value = NaN; }
    lastTime = Number.isFinite(value) && value >= lastTime ? value : NaN;
    return lastTime;
  }

  function completed() {
    // A failed clock reading cannot invalidate a receipt already obtained.
    if (completions.length === MAX_REQUEST_STARTS_PER_WINDOW) completions.shift();
    completions.push(time());
  }

  async function wait(elapsed) {
    try {
      let wake;
      const alarm = new NativePromise(resolve => { wake = resolve; });
      const timer = setTimeout(wake, REQUEST_START_WINDOW_MS + 1 - Math.floor(elapsed));
      cancel = () => { clearTimeout(timer); wake(); };
      if (stopped) cancel();
      await alarm;
      return !stopped && time() - completions[0] >= REQUEST_START_WINDOW_MS;
    } catch {
      return false;
    } finally {
      cancel = null;
    }
  }

  // Keep the ordinary submission synchronous up to the child callback.
  // Only a full window with time remaining introduces an async boundary.
  function beforeDispatch() {
    if (stopped || !Number.isFinite(lastTime)) return false;
    if (completions.length < MAX_REQUEST_STARTS_PER_WINDOW) return true;
    const elapsed = time() - completions[0];
    if (!Number.isFinite(elapsed)) return false;
    return elapsed >= REQUEST_START_WINDOW_MS || wait(elapsed);
  }

  function stop() {
    stopped = true;
    if (cancel) cancel();
  }
  return Object.freeze({ beforeDispatch, completed, stop });
}
