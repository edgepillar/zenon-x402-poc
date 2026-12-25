import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { KeyStore } from 'znn-typescript-sdk';

import { createApiCreditServicePacing } from './api-credit-service-pacing.js';
import { envInt, loadDotEnv } from './env.js';
import { explainFailure } from './explain-failure.js';
import { PrepaidBuyer, capabilityPublicKey } from './prepaid-buyer.js';
import { useAllProcessors } from './proof-of-work.js';
import { ExactZenonScheme } from './x402-exact-zenon-client-scheme.js';
import { ExactZenonClient } from './zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from './zenon/operator-trusted-execution-policy-selector.js';

const USAGE = `usage: node src/prepaid-buyer-cli.js create <new directory>
       node src/prepaid-buyer-cli.js buy <directory> <offer file> <limit in atomic units>
       node src/prepaid-buyer-cli.js use <directory> <number of requests>`;
const PAUSE_MS = 5_000;
const PATIENCE_MS = 5 * 60_000; // For a provider that starts again.
const AWAY_MS = 60_000; // For one that does not answer at all.
const AWAY = ['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'];

const [command, directory, ...values] = process.argv.slice(2);
const path = name => join(directory, name);
const read = name => readFileSync(path(name), 'utf8');
/** The file is complete, or it is not there. So a program that stops meanwhile can start again. */
function save(name, text) {
  writeFileSync(path(`${name}.new`), text, { mode: 0o600, flush: true });
  renameSync(path(`${name}.new`), path(name));
}

/**
 * The wallet, the network and its acknowledgements are those of `npm run buyer`. The
 * provider knows only payments without a salt. A copy of one gains nothing, because the
 * grant belongs to the key of the buyer.
 */
function openWallet() {
  const { env } = process, { policy, rpcUrl } = selectOperatorTrustedExecutionPolicy(env);
  useAllProcessors();
  return new ExactZenonClient({
    operatorTrustedChainPolicy: policy, rpcUrl, environment: env, salted: false,
    checksBalance: true, asksAhead: true, separateConnections: true,
  });
}

function openBuyer(offer, limit) {
  const { network, asset } = offer.requirement;
  const client = new x402Client()
    .setSpendControls({ allowedAssets: [{ network, asset, maxAmountPerPayment: limit }] })
    .register(network, new ExactZenonScheme(openWallet()));
  return new PrepaidBuyer({
    offer, client: new x402HTTPClient(client), capabilityKey: createPrivateKey(read('capability-key.pem')),
  });
}

/** Makes the key that signs the requests and prints what the provider needs. */
function create() {
  const { ZENON_MNEMONIC: mnemonic } = process.env;
  if (!mnemonic) throw new Error('set ZENON_MNEMONIC to the wallet that will pay');
  const address = KeyStore.fromMnemonic(mnemonic).getKeyPair(envInt('ZENON_ACCOUNT_INDEX', 0)).getAddress().toString();
  const { privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(directory, { mode: 0o700 });
  save('capability-key.pem', privateKey.export({ format: 'pem', type: 'pkcs8' }));
  console.log(JSON.stringify({ address, capabilityPublicKey: capabilityPublicKey(privateKey) }));
}

/** A new payment is safe only if the network never got the refused one. */
async function giveUp(payment, reason) {
  if (await openWallet().placeOf(payment) === 'published') {
    throw new Error(`the provider refused the payment (${reason}), but the network has it. Do not pay again`);
  }
  renameSync(path('payment.json'), path(`refused-${payment.payload.transaction.hash}.json`));
  throw new Error(`the provider refused the payment: ${reason}. Start again to sign a new one`);
}

/**
 * Repeats a question while the provider is away, for example because somebody starts it again. A
 * payment and a request count only once, so nothing is lost if the provider got it the first time.
 */
async function untilBack(ask) {
  const from = performance.now();
  for (let isAway = false; ; await sleep(PAUSE_MS)) {
    try { return await ask(); } catch (error) {
      if (!AWAY.includes(error.cause?.code) || performance.now() - from > AWAY_MS) throw error;
      if (!isAway) console.log('The provider does not answer. Trying again');
      isAway = true;
    }
  }
}

/**
 * Sends the payment. If the provider got it and could not send it on, it starts again by itself,
 * and takes the same payment then.
 */
async function send(buyer, payment) {
  const deadline = performance.now() + PATIENCE_MS;
  for (let isInterrupted = false; ; await sleep(PAUSE_MS)) {
    try { return await untilBack(() => buyer.pay(payment)); } catch (error) {
      const isStarting = isInterrupted && error.cause?.code !== undefined;
      if (performance.now() > deadline || (error.status !== 503 && !isStarting)) throw error;
      if (!isInterrupted) console.log('The provider could not take the payment yet. Trying again');
      isInterrupted = true;
    }
  }
}

/** Pays once, even if it is started again, and waits for the grant. */
async function buy(offerPath, limit) {
  const signed = existsSync(path('payment.json')), text = signed ? read('offer.json') : readFileSync(offerPath, 'utf8');
  const offer = JSON.parse(text), buyer = openBuyer(offer, limit);
  if (!signed) {
    const payment = JSON.stringify(await buyer.preparePayment());
    writeFileSync(path('offer.json'), text, { mode: 0o600 });
    save('payment.json', payment);
  }
  const payment = JSON.parse(read('payment.json')), refusal = await send(buyer, payment);
  if (refusal !== null) await giveUp(payment, refusal);
  console.log(`Paid ${offer.requirement.amount} atomic units. Waiting for the grant`);
  let grant = null;
  for (;;) {
    try { grant = await buyer.findGrant(payment); }
    catch (error) {
      // The provider may restart meanwhile.
      if (error.cause?.code === undefined) throw error;
    }
    if (grant !== null) break;
    if (Date.now() >= offer.expiresAt) throw new Error('the offer expired and the provider activated no grant');
    await sleep(PAUSE_MS);
  }
  if (!existsSync(path('grant.json'))) save('grant.json', JSON.stringify({ grantId: grant.grantId }));
  console.log(`Bought ${grant.totalUnits} requests. ${grant.availableUnits} are left`);
}

/** The provider gives no reason for a refused request. Usually none is left. */
async function explain(buyer, error) {
  const grant = await buyer.findGrant(JSON.parse(read('payment.json'))).catch(() => null);
  throw grant?.availableUnits === 0 ? new Error(`all ${grant.totalUnits} requests are used. Buy another offer`) : error;
}

/** Uses the next requests and keeps every result. */
async function use(count) {
  if (!existsSync(path('grant.json'))) throw new Error('buy the offer first');
  const buyer = openBuyer(JSON.parse(read('offer.json')), '1'), { grantId } = JSON.parse(read('grant.json'));
  const results = existsSync(path('results.jsonl')) ? read('results.jsonl').split('\n').length - 1 : 0;
  const pacing = createApiCreditServicePacing();
  for (let number = results + 1; number <= results + count; number += 1) {
    const requestId = `request.${number}`;
    await pacing.beforeDispatch();
    const result = await untilBack(() => buyer.request(grantId, requestId)).catch(error => explain(buyer, error));
    pacing.completed();
    appendFileSync(path('results.jsonl'), `${JSON.stringify({ requestId, result })}\n`, { mode: 0o600 });
    console.log(requestId, JSON.stringify(result));
  }
}

try {
  loadDotEnv();
  if (command === 'create' && directory !== undefined && values.length === 0) create();
  else if (command === 'buy' && values.length === 2) await buy(...values);
  else if (command === 'use' && /^[1-9]\d*$/.test(values.join(' '))) await use(Number(values[0]));
  else throw new Error(USAGE);
} catch (error) {
  const message = explainFailure(error) ?? `${error.message}${error.cause?.code ? ` (${error.cause.code})` : ''}`;
  console.error(`Buyer stopped: ${message}`);
  process.exitCode = 1;
}
