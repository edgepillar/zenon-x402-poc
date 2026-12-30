// Runs scripts/try-public-testnet.mjs on a synthetic node. With coins, it pays on the real network.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as sdk from 'znn-typescript-sdk';

import { ROOT, createLab, mnemonic } from '../test-support/command-lab.mjs';

const SCRIPT = join(ROOT, 'scripts', 'try-public-testnet.mjs');
const isInstalled = existsSync(join(ROOT, 'test-support', 'official-packages', 'node_modules'));

test('one command pays in every way', {
  timeout: 900_000, skip: isInstalled ? false : 'The official packages are not installed',
}, async t => {
  const { node, directory, certPath, server, start } = await createLab(t, { empty: true });
  // As many transactions of others as fit into a momentum of the public testnet.
  node.setCrowd(2_800);
  const { value: advice } = await start(SCRIPT, [], {}).lines[Symbol.asyncIterator]().next();
  assert.match(advice, /^Run "node examples\/first-payment.mjs" first/);
  const first = join(directory, '.runtime', 'first-payment');
  mkdirSync(first, { recursive: true });
  writeFileSync(join(first, 'wallet.txt'), `${mnemonic}\n`);
  copyFileSync(certPath, join(first, 'tls-cert.pem'));
  copyFileSync(server.TLS_KEY_FILE, join(first, 'tls-key.pem'));
  const [payer, seller] = [0, 1].map(index => sdk.KeyStore.fromMnemonic(mnemonic).getKeyPair(index).getAddress().toString());

  // The network adds momentums by itself.
  const clock = setInterval(() => node.advance(1), 500);
  t.after(() => clearInterval(clock));
  const fails = async (...ways) => {
    const poor = start(SCRIPT, ways, {}), lines = [];
    for await (const line of poor.lines) lines.push(line);
    assert.equal(await poor.exit, 1);
    return lines;
  };
  const runs = join(directory, '.runtime', 'public-testnet');
  const readLast = () => JSON.parse(readFileSync(join(runs, readdirSync(runs).sort().at(-1), 'results.json'), 'utf8'));
  // Several problems of a node have the same sentence. The record also has the name of this one.
  node.refuse('stats.syncInfo');
  assert.match((await fails())[1], /^Stopped: The Zenon node did not answer as expected/);
  assert.deepEqual([readLast().stopped.codes, readLast().ways], [['node_health_unavailable'], []]);
  node.refuse(null);
  // Without coins, for example after a reset, it tries nothing.
  const [, stopped, , none] = await fails();
  assert.match(stopped, /^Stopped: The wallet has no test coins, .* Run "node examples\/first-payment\.mjs"/);
  assert.match(none, /^0 of 0 ways worked/);
  assert.equal(`Stopped: ${readLast().stopped.error}`, stopped);
  // The coins for one payment are enough for one way. The next one fails with a reason that does not name a
  // folder of this computer.
  node.give(payer, '100000');
  const lines = await fails('1', '2');
  assert.equal(lines.some(line => line.startsWith('   Failed: The wallet does not have enough coins')), true, lines.join('\n'));
  assert.match(lines.at(-1), /^1 of 2 ways worked/);

  node.give(payer, '1000000000');
  node.give(payer, '10000000000', sdk.QSR_ZTS.toString());
  const output = await start(SCRIPT, [], { HOME: process.env.HOME }).output(line => t.diagnostic(line));
  const { ways, payTo, stopped: end } = readLast();
  assert.equal(end, undefined);
  assert.equal(payTo, seller);
  assert.deepEqual(ways.filter(({ error }) => error !== undefined), []);
  // Only what is not installed here is left out.
  const skipped = ways.flatMap(({ skipped: reason = [] }) => reason);
  assert.deepEqual(skipped.filter(reason => !/is not (installed|downloaded)|needs Node\.js 24 or 26/.test(reason)), []);
  assert.match(output.at(-1), new RegExp(`^${ways.length - skipped.length} of ${ways.length - skipped.length} ways worked`));
  // The record has every payment on the network. The seller has also received the one from before.
  const recorded = new Set(ways.flatMap(({ transactions = [] }) => transactions.map(({ hash }) => hash)));
  const sales = node.published.filter(({ toAddress }) => toAddress === seller);
  const refund = ways.find(({ way }) => way === 'The seller gives a payment back').transactions.at(-1).hash;
  assert.deepEqual([...recorded].filter(hash => hash !== refund).sort(), sales.map(({ hash }) => hash).sort());
  assert.deepEqual(node.published.filter(({ hash }) => hash === refund).map(({ address, toAddress }) => [address, toAddress]), [[seller, payer]]);
});
