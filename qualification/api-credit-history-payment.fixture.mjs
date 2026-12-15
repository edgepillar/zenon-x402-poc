// Count calls from the owner and its funding preflight only. The payer,
// provider and profile decoders retain their ordinary memory ports.
import { registerHooks } from 'node:module';

const owner = new URL('../src/service-credit-recovery-inspection-owner.js?history-payment', import.meta.url);
const funding = new URL('./api-credit-funding-inspection-profile.js?history-payment', owner);
const checkpoint = new URL('./x402-original-payment-checkpoint-client.js?history-payment', owner);
const calls = new Map([
  ['./zenon/transaction-planner.js', 'validateZenonUnsignedUserSendHash'],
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
    const parent = context.parentURL;
    if (parent === owner.href && name === './api-credit-funding-inspection-profile.js') {
      return { url: funding.href, shortCircuit: true };
    }
    if (parent === funding.href && name === './x402-original-payment-checkpoint-client.js') {
      return { url: checkpoint.href, shortCircuit: true };
    }
    if ((parent === owner.href || parent === funding.href || parent === checkpoint.href) && calls.has(name)) {
      return { url, shortCircuit: true };
    }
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
