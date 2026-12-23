// Makes one real x402 payment on the public Zenon testnet.
//
//   node examples/first-payment.mjs
//
// It makes a test wallet, waits for free test coins and receives them. Then it starts a
// facilitator and a shop on this computer and buys from the shop with the official x402
// client. All its files are in `.runtime/first-payment`. Started again, it continues or
// pays once more. See docs/PUBLIC_TESTNET_PAYMENT.md.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { explainFailure } from '../src/explain-failure.js';
import { useAllProcessors } from '../src/proof-of-work.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';
import { ZenonTestWallet } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import {
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
  PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT, PUBLIC_TESTNET_EPOCHS, TESTNET_LIVE_ACKNOWLEDGEMENT,
} from '../src/zenon/operator-trusted-testnet-profile.js';

const FAUCET = 'https://faucet.zenonhub.io/', EXPLORER = 'https://explorer.testnet.zenon.info';
const PRICE = 100_000n; // 0.001 ZNN
const PAUSE_MS = 10_000;
const ATTEMPTS = 5;

// The SDK writes a few lines for each connection. Only our own lines matter here.
const print = console.log.bind(console);
console.log = () => {};

const { profileName, eventId, rpcEndpoint } = PUBLIC_TESTNET_EPOCHS.at(-1);
const env = process.env.ZENON_CHAIN_PROFILE_NAME ? { ...process.env } : {
  ...process.env,
  PAYMENT_MODE: 'zenon',
  ZENON_CHAIN_PROFILE_NAME: profileName,
  ZENON_DYNAMIC_PLASMA_EPOCH_EVENT_ID: eventId,
  ZENON_RPC_URL: rpcEndpoint,
  ZENON_OPERATOR_TRUST_ACK: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_OPERATOR_TRUST_ACKNOWLEDGEMENT,
  ZENON_DYNAMIC_PLASMA_WSS_ACK: PUBLIC_TESTNET_DYNAMIC_PLASMA_RESET_EPOCH_WSS_ACKNOWLEDGEMENT,
  ZENON_LIVE_ACK: TESTNET_LIVE_ACKNOWLEDGEMENT,
};
const { policy, chainProfile, rpcUrl = env.ZENON_RPC_URL } = selectOperatorTrustedExecutionPolicy(env);
const messageOf = error => explainFailure(error) ?? (error.message || error.code);
const znn = amount => `${(Number(amount) / 1e8).toFixed(8).replace(/\.?0+$/, '')} ZNN`;

const folder = resolve('.runtime', 'first-payment'), file = name => join(folder, name);
mkdirSync(folder, { recursive: true, mode: 0o700 });
if (!existsSync(file('wallet.txt'))) writeFileSync(file('wallet.txt'), ZenonTestWallet.createMnemonic(), { mode: 0o600 });
const mnemonic = readFileSync(file('wallet.txt'), 'utf8').trim();
const open = accountIndex => new ZenonTestWallet({ mnemonic, accountIndex, policy, chainProfile, rpcUrl });
// Both belong to you: the first account buys, the second one sells.
const buyer = open(0), seller = open(1);
useAllProcessors();

/** Waits until the buyer can pay. A transfer from the faucet has to be received first. */
async function getCoins() {
  for (let asked = false, failures = 0; ;) {
    try {
      const { balance, waiting: [transfer] } = await buyer.status();
      failures = 0;
      if (balance >= PRICE) return print(`The wallet has ${znn(balance)}`);
      if (transfer !== undefined) {
        print(`Receiving ${znn(transfer.amount)}. This can take a few minutes`);
        await buyer.receive(transfer.hash);
        continue;
      }
      if (!asked) print(`Open ${FAUCET} and ask for ZNN for this address:\n\n  ${buyer.address}\n\nWaiting for the coins`);
      asked = true;
    } catch (error) {
      // The node is far away. A few lost connections are no reason to stop.
      failures += 1;
      if (failures === ATTEMPTS) throw error;
      if (failures === 1) print(`${messageOf(error)}. Trying again`);
    }
    await sleep(PAUSE_MS);
  }
}

const freePort = () => new Promise((done, fail) => {
  const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => done(String(port)));
  });
});

/** The shop keeps its address. An unfinished payment is only good for the same one. */
async function getPorts() {
  if (!existsSync(file('ports.json'))) {
    writeFileSync(file('ports.json'), JSON.stringify({ PORT: await freePort(), FACILITATOR_PORT: await freePort() }));
  }
  return JSON.parse(readFileSync(file('ports.json'), 'utf8'));
}

function makeCertificate() {
  if (existsSync(file('tls-cert.pem'))) return;
  const { status } = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '3650', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', file('tls-key.pem'), '-out', file('tls-cert.pem'),
  ], { stdio: 'ignore' });
  if (status !== 0) throw new Error('openssl is needed to make a certificate');
}

/** Starts a command of this repository. `line` waits for a line that starts with this text and returns the rest. */
function start(script, args, settings) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
    cwd: folder, env: { ...env, ...settings }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', text => { errors += text; });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    stop: () => child.kill('SIGTERM'),
    async line(text) {
      for (;;) {
        const { value, done } = await lines.next();
        if (done) throw new Error(/^Stopped: (.*)/m.exec(errors)?.[1] ?? `${script} ended early: ${errors.trim()}`);
        if (value.startsWith(text)) return value.slice(text.length);
      }
    },
  };
}

async function buy() {
  const ports = await getPorts(), url = `https://127.0.0.1:${ports.PORT}/paid`, facilitator = start('src/facilitator-cli.js', [], ports);
  let shop;
  try {
    await facilitator.line('x402 facilitator listening');
    shop = start('examples/official-server.mjs', [], {
      ...ports, ZENON_PAY_TO: seller.address, ZENON_AMOUNT: String(PRICE), TLS_CERT_FILE: 'tls-cert.pem', TLS_KEY_FILE: 'tls-key.pem',
    });
    await shop.line('Selling ');
    print(`Paying ${znn(PRICE)} for ${url}. This can take a few minutes`);
    const client = start('examples/official-client.mjs', [url, String(PRICE)], {
      ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: file('tls-cert.pem'),
    });
    const { success, transaction, network, errorReason, errorMessage } = JSON.parse(await client.line('Receipt: '));
    if (!success) throw new Error(`the shop refused the payment: ${errorReason} (${errorMessage})`);
    return { network, transaction, resource: JSON.parse(await client.line('Resource: ')) };
  } finally {
    shop?.stop();
    facilitator.stop();
  }
}

try {
  print('This sends real transactions on the public testnet. Its coins have no value.');
  await getCoins();
  makeCertificate();
  const { network, transaction, resource } = await buy();
  const receipt = {
    network, chain: chainProfile, transaction, payer: buyer.address, payTo: seller.address, amount: String(PRICE),
    asset: await resolveZenonAsset('ZNN'), paidAt: new Date().toISOString(), resource,
  };
  writeFileSync(file('receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  print(`Paid. The shop answered ${JSON.stringify(resource)}\n\n  ${EXPLORER}/transaction/${transaction}\n`);
  print(`The receipt is in ${file('receipt.json')}`);
} catch (error) {
  console.error(`Stopped: ${messageOf(error)}. Start the command again to continue. It does not pay twice for one purchase.`);
  process.exitCode = 1;
} finally {
  // A connection of the SDK would keep the process alive for some more seconds.
  process.exit();
}
