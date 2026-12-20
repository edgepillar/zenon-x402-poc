import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { MAX_REQUEST_STARTS_PER_WINDOW, REQUEST_START_WINDOW_MS } from './service-credit-http.js';

const now = performance.now.bind(performance);
const NativePromise = Promise;

// A timer can wake just before the window closes. Only a progressing
// clock can request a second alarm, and only for the missing interval.
export function serviceWindowCorrectionMs(previous, elapsed) {
  if (!Number.isFinite(previous) || previous < 0 || !Number.isFinite(elapsed) || elapsed <= previous) return 0;
  const remaining = REQUEST_START_WINDOW_MS - elapsed;
  return remaining > 0 && remaining <= 5 ? Math.ceil(remaining) : 0;
}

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
      let delay = REQUEST_START_WINDOW_MS + 1 - Math.floor(elapsed);
      for (let attempt = 0; attempt < 2; attempt++) {
        let wake;
        const alarm = new NativePromise(resolve => { wake = resolve; });
        const timer = setTimeout(wake, delay);
        cancel = () => { clearTimeout(timer); wake(); };
        if (stopped) cancel();
        await alarm;
        cancel = null;
        if (stopped) return false;
        const span = time() - completions[0];
        if (span >= REQUEST_START_WINDOW_MS) return true;
        delay = serviceWindowCorrectionMs(elapsed, span);
        if (!delay) return false;
      }
      return false;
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
