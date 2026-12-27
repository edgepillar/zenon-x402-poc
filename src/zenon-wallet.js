import { prepareProofOfWork, useAllProcessors } from './proof-of-work.js';
import { StoredZenonPayments } from './stored-zenon-payments.js';
import { ExactZenonClient } from './zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from './zenon/operator-trusted-execution-policy-selector.js';

/**
 * Opens the wallet of a program that pays on its own.
 *
 * The network and the words of the wallet come from `environment`, as for `npm run buyer`.
 * `limits` says what the program may spend, as `SpendingLimits` describes. The wallet keeps
 * its payments in `folder`, as `StoredZenonPayments` describes. After each payment, it prepares
 * the proof of work of the next one.
 */
export function openZenonWallet({ limits, environment = process.env, accountIndex, folder } = {}) {
  if (limits === undefined) throw new Error('Name what this wallet may spend in "limits"');
  // The check takes only a plain object. In Deno, `process.env` is none.
  const { policy, rpcUrl, warning } = selectOperatorTrustedExecutionPolicy({ ...environment });
  process.emitWarning(warning.replace(/^Warning: /, ''));
  useAllProcessors();
  const client = new ExactZenonClient({
    operatorTrustedChainPolicy: policy, rpcUrl, environment, accountIndex,
    checksBalance: true, asksAhead: true, separateConnections: true,
  });
  return new StoredZenonPayments(client, { folder, limits, onPaid: prepareProofOfWork });
}
