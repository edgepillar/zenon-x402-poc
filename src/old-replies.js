import { setImmediate as pause } from 'node:timers/promises';

const HOUR_MS = 3_600_000, STEP = 50;

/**
 * Forgets what a shop has answered more than so many `hours` ago, now and every hour after that. Without this, its files grow for ever. It
 * goes in small steps, so buyers do not wait for it. Returns a function that ends it. `replies` are `PaidReplies` and `credits` are `X402Credits`.
 */
export function forgetOldReplies(hours, { replies, credits }) {
  let isEnded = false;
  const steps = [most => replies?.forget(Date.now() - hours * HOUR_MS, most), most => credits?.forgetReplies(Date.now() - hours * HOUR_MS, most)];
  async function forget() {
    try { for (const step of steps) while (!isEnded && step(STEP) === STEP) await pause(); } catch (error) {
      // The shop can still sell, and the next hour brings another try.
      console.error(`Old replies stay for now: ${error.message}`);
    }
  }
  const timer = setInterval(forget, HOUR_MS).unref();
  forget();
  return () => {
    isEnded = true;
    clearInterval(timer);
  };
}
