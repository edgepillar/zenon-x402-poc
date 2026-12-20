// Exercise the history owner with declared time and the existing memory
// stores. Only this import of the owner sees the clock and timer below.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { canonicalJson } from '../src/canonical.js';
import { decodeApiCreditRecordedHistoryProfile } from '../src/api-credit-recovery-inspection-profile.js';

const clockUrl = 'data:text/javascript,' + encodeURIComponent(`
  export const clock = {};
  export const performance = { now: () => clock.read() };
  export const setTimeout = (resume, delay) => clock.wait(resume, delay);
`);
const ownerUrl = new URL('../src/service-credit-recovery-inspection-owner.js?history-pacing', import.meta.url);
const { clock } = await import(clockUrl);
const hook = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === ownerUrl.href && (name === 'node:perf_hooks' || name === 'node:timers')) {
      return { url: clockUrl, shortCircuit: true };
    }
    return next(name, context);
  },
});
let inspect;
try {
  ({ runServiceCreditRecordedHistoryInspectionOwner: inspect } = await import(ownerUrl.href));
} finally { hook.deregister(); }

export async function checkHistoryPacing(check, paired) {
  async function run(count, perRead, expectedDelay, { wakes = [], correction, stopAt, refuse = false } = {}) {
    const { fixture, payer, trace } = await paired('matched', 1);
    const { selection, payerOptions, backendOptions, authorizationHeader } = fixture.raw;
    // Count even a miss conservatively. It still brackets the original with
    // two paired reads at the selected checkpoint without reaching a backend.
    const requests = Array.from({ length: count }, (_, i) => ({ requestId: 'missing.' + i, authorizationHeader }));
    const profiles = decodeApiCreditRecordedHistoryProfile(canonicalJson({
      recordedHistoryVersion: 1, selection, payerOptions, backendOptions, requests,
    }));
    // The paired reader commits six startup scans and four per miss.
    const completed = () => (payer.trace.filter(entry => entry === 'COMMIT').length - 6) / 4;
    const samples = [], delays = [];
    let waited = 0, expired = false;
    clock.read = () => {
      const reads = completed();
      samples.push(reads);
      return reads * perRead + waited;
    };
    clock.wait = (resume, delay) => {
      delays.push([completed(), delay]);
      waited += wakes[delays.length - 1] ?? delay;
      expired = delays.length === stopAt;
      resume();
    };
    const requireOpening = Object.freeze(() => { if (expired) throw Error('declared stop'); });
    const pending = inspect({ profiles, ports: fixture.recordedPorts, requireOpening });
    if (refuse || stopAt) {
      await assert.rejects(pending, { stage: 'ADMISSION_WINDOW' });
      assert.equal(completed(), 64);
    } else {
      const results = await pending;
      assert.deepEqual(results.map(r => r.requestId), requests.map(r => r.requestId));
      assert.ok(results.every(r => r.status === 'CLIENT_ORIGINAL_NOT_RECORDED'));
      assert.equal(completed(), count);
    }
    const expected = expectedDelay === null ? [] : [[64, expectedDelay]];
    if (correction) expected.push([64, correction]);
    assert.deepEqual(delays, expected);
    if (count <= 64) assert.deepEqual(samples, []);
    else assert.deepEqual(samples, [count - 64, 64, ...Array(expected.length - (stopAt ? 1 : 0)).fill(64)]);
    assert.equal(fixture.backendReads, 0);
    assert.equal(payer.trace.at(-1), 'close');
    assert.equal(trace.at(-1), 'close');
    delete clock.read;
    delete clock.wait;
  }

  await check('history stays in one admission window through read 64', () => run(64, 0, null));
  await check('history counts work within the admission window before read 65', async () => {
    await run(65, 0, 1001);
    await run(65, 5, 686);
    await run(100, 10.125, 718);
    await run(100, 40, 1);
  });
  await check('history with a covered window still yields for a stop', () => run(100, 40, 1, { stopAt: 1 }));
  await check('history refuses an early timer before read 65', () =>
    run(100, 10, 721, { wakes: [714.99], refuse: true }));
  await check('history completes the original window after a short wake', async () => {
    await run(100, 10, 721, { wakes: [719.75, 0.25], correction: 1 });
    await run(65, 0, 1001, { wakes: [995], correction: 5 });
  });
  await check('history refuses a second short wake without another read', () =>
    run(100, 10, 721, { wakes: [719.75, 0.125], correction: 1, refuse: true }));
  await check('history cannot extend a stopped window with a correction', async () => {
    await run(100, 10, 721, { wakes: [719.75], stopAt: 1 });
    await run(100, 10, 721, { wakes: [719.75], correction: 1, stopAt: 2 });
  });
  await check('history refuses a stalled or unreliable correction clock', async () => {
    // The last 28 reads already took 997.5 ms. A stale sample cannot earn another delay.
    for (const step of [0, -0.5, NaN]) await run(100, 35.625, 4, { wakes: [step], refuse: true });
    await run(100, 10, 721, { wakes: [719.75, -1], correction: 1, refuse: true });
  });
}
