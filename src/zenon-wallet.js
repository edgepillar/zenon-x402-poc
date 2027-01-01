import { join, resolve } from 'node:path';

import { sellersIn } from './allowed-sellers.js';
import { trustExtraCertificates } from './extra-certificates.js';
import { prepareProofOfWork, useAllProcessors } from './proof-of-work.js';
import { keepSdkQuiet } from './quiet-sdk.js';
import { SeveralAccounts, folderOf } from './several-accounts.js';
import { StoredZenonPayments } from './stored-zenon-payments.js';
import { ExactZenonClient } from './zenon-payment.js';
import { readNetwork } from './network-settings.js';

const MOST = 50;

/**
 * Opens the wallet of a program that pays on its own.
 *
 * The network and the words of the wallet come from `environment`, as for `npm run buyer`.
 * `limits` says what the program may spend, as `SpendingLimits` describes. The wallet keeps
 * its payments in `folder`, as `StoredZenonPayments` describes. After each payment, it prepares
 * the proof of work of the next one.
 *
 * With `sellers` or the setting `ZENON_SELLERS`, it pays only them, as `allowOnly` describes.
 *
 * With `accounts` or the setting `ZENON_ACCOUNTS`, so many accounts of the wallet pay at the same time, from
 * `accountIndex` on. They share the limits. Each needs coins of its own.
 */
export function openZenonWallet({
  limits, environment = process.env, accountIndex, accounts = Number(environment.ZENON_ACCOUNTS || 1),
  folder = resolve('.runtime', 'payments'), sellers = sellersIn(environment.ZENON_SELLERS),
} = {}) {
  if (limits === undefined) throw new Error('Name what this wallet may spend in "limits"');
  if (!Number.isInteger(accounts) || accounts < 1 || accounts > MOST) throw new Error(`A wallet can pay with 1 to ${MOST} accounts`);
  const { policy, rpcUrl, warning } = readNetwork(environment);
  process.emitWarning(warning.replace(/^Warning: /, ''));
  trustExtraCertificates(environment);
  useAllProcessors();
  // It is done long before the first connection.
  keepSdkQuiet();
  const open = (index, own) => new StoredZenonPayments(new ExactZenonClient({
    operatorTrustedChainPolicy: policy, rpcUrl, environment, accountIndex: index,
    checksBalance: true, asksAhead: true, separateConnections: true,
  }), { folder: own, limits, spending: join(folder, 'spending.sqlite'), refunds: folder, sellers, onPaid: prepareProofOfWork });
  if (accounts === 1) return open(accountIndex, folder);
  const first = Number(accountIndex ?? environment.ZENON_ACCOUNT_INDEX ?? 0);
  // The first one has the same folder as a wallet with one account, so both know the same payments.
  return new SeveralAccounts(Array.from({ length: accounts }, (_, number) => (
    open(first + number, number === 0 ? folder : folderOf(folder, first + number))
  )));
}
