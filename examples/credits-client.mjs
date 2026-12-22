// Buys credits with one payment and uses them.
//
//   node examples/credits-client.mjs buy <address of the credits> <file> [limit in atomic units, 1 by default]
//   node examples/credits-client.mjs use <file> <address>
//
// The file keeps the key and the credit. The settings and the wallet are those of
// `npm run buyer`. See docs/CREDITS.md.
import { createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { x402Client, x402HTTPClient } from '@x402/core/client';

import { loadDotEnv } from '../src/env.js';
import { StoredZenonPayments } from '../src/stored-zenon-payments.js';
import { authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { ExactZenonClient, resolveZenonAsset } from '../src/zenon-payment.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';

const [command, ...values] = process.argv.slice(2), network = 'zenon:testnet';
const save = (file, content) => writeFileSync(file, JSON.stringify(content), { mode: 0o600 });

async function buy(address, file, limit = '1') {
  loadDotEnv();
  const { env } = process, { policy, rpcUrl, warning } = selectOperatorTrustedExecutionPolicy(env);
  console.error(warning);
  // The payment is for this key, so keep the key before paying.
  if (!existsSync(file)) {
    const { privateKey } = generateKeyPairSync('ed25519');
    save(file, { privateKey: privateKey.export({ format: 'pem', type: 'pkcs8' }) });
  }
  const kept = JSON.parse(readFileSync(file, 'utf8')), url = new URL(address);
  if (kept.credit) throw new Error(`${file} has a credit already`);
  url.searchParams.set('key', creditKey(createPrivateKey(kept.privateKey)));

  const wallet = new StoredZenonPayments(new ExactZenonClient({ operatorTrustedChainPolicy: policy, rpcUrl, environment: env }));
  const allowedAssets = [{ network, asset: await resolveZenonAsset('ZNN'), maxAmountPerPayment: limit }];
  const client = new x402HTTPClient(
    new x402Client().setSpendControls({ allowedAssets }).register(network, new ExactZenonScheme(wallet)),
  );
  const unpaid = await fetch(url, { method: 'POST' });
  const challenge = client.getPaymentRequiredResponse(name => unpaid.headers.get(name));
  if (challenge.resource.url !== url.href) throw new Error('the offer is for another resource');
  const payment = await client.createPaymentPayload(challenge);
  for (;;) {
    const reply = await fetch(url, { method: 'POST', headers: client.encodePaymentSignatureHeader(payment) });
    const { settleResponse } = await client.processPaymentResult(payment, name => reply.headers.get(name), reply.status);
    if (reply.ok) {
      save(file, { ...kept, credit: settleResponse.transaction });
      const { requests, left } = await reply.json();
      console.log(`Bought ${requests} requests. ${left} are left`);
      return;
    }
    if (settleResponse?.errorReason !== 'settlement_pending') {
      throw new Error(`the seller answered ${reply.status}, ${settleResponse?.errorReason ?? 'without a receipt'}`);
    }
    console.log('Waiting for the network');
    await sleep(5_000);
  }
}

async function use(file, url) {
  const { privateKey, credit } = JSON.parse(readFileSync(file, 'utf8')), request = randomUUID();
  const headers = { Authorization: authorizeCreditRequest(createPrivateKey(privateKey), { credit, request, url }) };
  // The same request again costs nothing, so a lost connection is no problem.
  const ask = () => fetch(url, { headers });
  const reply = await ask().catch(ask);
  console.log(reply.status, await reply.text());
}

try {
  if (command === 'buy') await buy(...values);
  else if (command === 'use') await use(...values);
  else throw new Error('Use "buy" or "use"');
} catch (error) {
  console.error(`Stopped: ${error.message}. The same command continues, and it does not pay twice.`);
  process.exitCode = 1;
}
