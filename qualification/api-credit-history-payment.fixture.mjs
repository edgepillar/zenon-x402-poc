// Count only the inspection owner's calls. The payer and provider keep
// their normal memory ports and all five functions run their real code.
import { registerHooks } from 'node:module';

const owner = new URL('../src/service-credit-recovery-inspection-owner.js?history-payment', import.meta.url);
const calls = new Map([
  ['./service-credit-pilot-original-payment-checkpoint.js', 'restoreOriginalPaymentCheckpoint'],
  ['./x402-wire.js', 'decodeB64Json'],
  ['./service-credit-original-request-custody-contract.js', 'captureOriginalServiceDispatchIntent'],
  ['./service-credit-zenon-funding-evidence.js', 'deriveZenonFundingObserverTarget'],
  ['./service-credit-model.js', 'assertServiceCreditGrantSnapshot'],
]);
const modules = [...calls].map(([path, name]) => {
  const url = JSON.stringify(new URL(path, owner).href);
  return `
    export * from ${url};
    import { ${name} as real_${name} } from ${url};
    export function ${name}(...args) {
      counts.${name}++;
      return real_${name}(...args);
    }`;
});
const url = 'data:text/javascript,' + encodeURIComponent('export const counts = {};\n' + modules.join('\n'));
const { counts } = await import(url);
const hook = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === owner.href && calls.has(name)) return { url, shortCircuit: true };
    return next(name, context);
  },
});
let inspect;
try {
  ({ runServiceCreditRecordedHistoryInspectionOwner: inspect } = await import(owner.href));
} finally { hook.deregister(); }

export async function countHistoryPaymentCalls(fixture, profiles) {
  for (const name of calls.values()) counts[name] = 0;
  const rows = await inspect({ profiles, ports: fixture.recordedPorts, requireOpening: fixture.guard });
  return { rows, counts: { ...counts } };
}
