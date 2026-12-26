// Asks the public testnet and the synthetic node of the tests the same questions, and shows where their
// answers have another form. A test can only find what the synthetic node does like a real one. It also
// sends the public testnet blocks that break a rule, and compares its words with those that
// test/refused-blocks.test.mjs expects from the synthetic node.
//
//   node scripts/compare-synthetic-node.mjs
//
// It changes nothing: the blocks are of a new, empty account, and no node can take them. The questions are
// about the newest payment in docs/evidence that its seller has received. After a reset of the testnet, a
// newer one has to be there first.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { KeyStore, TokenStandard } from 'znn-typescript-sdk';

import { openZenonWallet } from '../src/zenon-wallet.js';
import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { refusedBlocks } from '../test-support/refused-blocks.mjs';

const NOBODY = 'f'.repeat(64);
const print = console.log.bind(console), ends = [], context = { after: end => ends.unshift(end) };
// The SDK writes a few lines for each connection.
console.log = () => {};

/** One connection without the SDK, because the SDK drops what it does not know. */
async function connect(url) {
  const socket = new WebSocket(url), waiting = new Map();
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`No connection to ${url}`));
  });
  socket.onmessage = ({ data }) => {
    const { id, ...answer } = JSON.parse(data);
    waiting.get(id)?.(answer);
  };
  return (method, ...params) => new Promise(resolve => {
    waiting.set(waiting.size, resolve);
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: waiting.size - 1, method, params }));
  });
}

/** Lines for all fields that only one of two answers has, or that have another type. Empty lists say nothing. */
function differences(real, synthetic, path = '') {
  const typeOf = value => (value === null ? 'null' : Array.isArray(value) ? 'list' : typeof value), types = [real, synthetic].map(typeOf);
  if (types[0] !== types[1]) return [`${path || 'the answer'}: ${types[0]} in the real answer, ${types[1]} in ours`];
  if (types[0] === 'list') return real.length > 0 && synthetic.length > 0 ? differences(real[0], synthetic[0], `${path}[]`) : [];
  if (types[0] !== 'object') return [];
  return [...new Set([...Object.keys(real), ...Object.keys(synthetic)])].flatMap(name => {
    const has = [real, synthetic].map(answer => Object.hasOwn(answer, name));
    // The names in this one are tokens, and each account has others.
    if (path.endsWith('balanceInfoMap')) return [];
    return has[0] && has[1] ? differences(real[name], synthetic[name], `${path}.${name}`) : [`${path}.${name}: only in ${has[0] ? 'the real answer' : 'ours'}`];
  });
}

try {
  const evidence = new URL('../docs/evidence/', import.meta.url), names = readdirSync(evidence).filter(name => /^public-testnet-.*\.json$/.test(name)).sort();
  const { payments, received } = names.map(name => JSON.parse(readFileSync(new URL(name, evidence), 'utf8'))).findLast(record => record.received.length > 0);
  const { block: paid } = payments.findLast(({ block: { hash } }) => received.some(({ fromBlockHash }) => fromBlockHash === hash)), lab = await createLab(context);
  lab.node.setBalance(1_000n);
  // The synthetic network needs such a payment too.
  const scheme = createZenonFacilitatorScheme({ environment: lab.settings, folder: join(lab.directory, 'facilitator') });
  const wallet = openZenonWallet({ limits: { [asset]: {} }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(lab.directory, 'wallet') });
  const offer = { scheme: 'exact', network, asset, amount: '1', payTo: paid.toAddress, maxTimeoutSeconds: 20, extra: scheme.getExtra() };
  const payment = await wallet.createPaymentPayload({ x402Version: 2, resource: { url: 'https://shop.example/' }, accepts: [offer] }, offer);
  if (!(await scheme.settle(payment, offer)).success) throw new Error('The synthetic node did not take the payment');

  const newcomer = KeyStore.newRandom().getKeyPair(0).getAddress().toString(), unknown = TokenStandard.fromCore(Buffer.alloc(10, 3)).toString();
  const questionsAbout = ({ address, toAddress, hash, height }) => [
    ['stats.networkInfo'], ['stats.syncInfo'], ['ledger.getFrontierMomentum'], ['ledger.getMomentumsByHeight', 60, 1], ['ledger.getMomentumByHash', NOBODY],
    ['embedded.spork.getAll', 0, 50], ['embedded.plasma.get', address], ['embedded.token.getByZts', asset], ['embedded.token.getByZts', unknown],
    ['embedded.plasma.getRequiredPoWForAccountBlock', { address, blockType: 2, toAddress, data: '' }],
    ['ledger.getFrontierAccountBlock', address], ['ledger.getAccountInfoByAddress', address], ['ledger.getAccountInfoByAddress', newcomer],
    ['ledger.getUnreceivedBlocksByAddress', toAddress, 0, 50], ['ledger.getUnreceivedBlocksByAddress', toAddress, 10, 50], ['ledger.getUnreceivedBlocksByAddress', toAddress, 0, 51],
    ['ledger.getUnconfirmedBlocksByAddress', address, 0, 50], ['ledger.getAccountBlocksByHeight', address, height, 1], ['ledger.getAccountBlocksByHeight', address, 9_999, 1],
    ['ledger.getAccountBlockByHash', hash], ['ledger.getAccountBlockByHash', NOBODY], ['no.such.method'],
    ['ledger.subscribe', 'accountBlocksByAddress', address], ['ledger.subscribe', 'nothing'],
  ];
  const [real, synthetic] = await Promise.all([PUBLIC_TESTNET_EPOCHS.at(-1).rpcEndpoint, lab.node.rpcUrl].map(connect));
  const questions = questionsAbout(payment.payload.transaction);
  let number = 0;
  for (const [index, [method, ...params]] of questionsAbout(paid).entries()) {
    const found = differences(await real(method, ...params), await synthetic(...questions[index]));
    number += found.length;
    for (const line of found) print(`${method}  ${line}`);
  }

  const { result: { chainIdentifier, height, hash } } = await real('ledger.getFrontierMomentum');
  const refused = await refusedBlocks({ chainIdentifier, momentum: { height, hash } });
  for (const { name, words, block } of refused) {
    const { error } = await real('ledger.publishRawTransaction', block);
    if (error?.message === words) continue;
    number += 1;
    print(`A block with ${name}: "${error?.message}" instead of "${words}"`);
  }
  print(number === 0 ? `All ${questions.length} answers have the same form, and all ${refused.length} refusals have the same words` : `${number} differences`);
  process.exitCode = number === 0 ? 0 : 1;
} catch (error) {
  print(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  for (const end of ends) await end();
  process.exit();
}
