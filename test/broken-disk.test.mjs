// The disks of a shop and of a buyer break at random: they are full, the system opens no more files, or a write ends in the middle. Each
// purchase still costs one payment, and it ends when the disks work again.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { readUndelivered } from '../src/sales.js';
import { ROOT, asset, createLab, createProject, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const SOURCE = pathToFileURL(ROOT).href, BREAK = `import '${SOURCE}test-support/broken-disk.mjs';\n`;
// A long game has other values, for example PURCHASES=100.
const { PURCHASES = '4', FAILURES = '0.08' } = process.env, MOST_TRIES = 4;

const BUYER = `${BREAK}
const { createZenonFetch, explainFailure } = await import('${SOURCE}src/zenon-fetch.js'), [, , url, folder, patience] = process.argv;
try {
  const reply = await createZenonFetch({ limits: { '${asset}': { day: '100000' } }, folder })(url, { signal: AbortSignal.timeout(Number(patience)) });
  console.log('RESULT', reply.status, (JSON.parse(await reply.text())).message);
} catch (error) { console.log('RESULT', explainFailure(error) ?? error.message); }
`;

test('no purchase costs more than one payment while the disks break, and all end after that', { timeout: 300_000 + 60_000 * PURCHASES }, async t => {
  const lab = await createLab(t), { directory, node } = lab, PORT = String(await freePort()), home = join(directory, 'home'), folder = join(home, '.runtime', 'payments');
  const project = createProject(directory, [join(ROOT, 'node_modules', '@x402')]), [shop, buyer] = ['shop.mjs', 'buyer.mjs'].map(name => join(project, name)), rate = join(directory, 'rate');
  node.setBalance(1_000_000n);
  // The time of this network usually goes on when somebody asks for a payment. A shop with a broken disk does not ask, and on the real network it goes on anyway.
  const clock = setInterval(() => node.advance(1), 1_000);
  t.after(() => clearInterval(clock));
  writeFileSync(shop, `${BREAK}await import('${SOURCE}examples/official-server.mjs');`);
  writeFileSync(buyer, BUYER);
  writeFileSync(rate, '0');
  const server = lab.start(shop, [], { PORT, ...lab.server, BROKEN_FOLDER: join(directory, '.runtime'), BROKEN_RATE_FILE: rate });
  await server.ready('Selling ');
  let hasEnded = false;
  server.exit.then(() => { hasEnded = true; });
  const ask = async (number, patience = 20_000) => {
    const output = await lab.start(buyer, [`https://127.0.0.1:${PORT}/paid?for=${number}`, folder, String(patience)], {
      ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath, BROKEN_FOLDER: home, BROKEN_RATE_FILE: rate,
    }).output();
    return output.find(line => line.startsWith('RESULT '))?.slice(7);
  };

  writeFileSync(rate, FAILURES);
  const DONE = '200 Paid with Zenon', numbers = Array.from({ length: Number(PURCHASES) }, (_, number) => number), done = new Set(), failures = [];
  for (const number of numbers) {
    for (let tries = 0; tries < MOST_TRIES && !done.has(number); tries += 1) {
      const result = await ask(number);
      if (result === DONE) done.add(number);
      else failures.push(result);
      assert(node.published.length <= number + 1, `${node.published.length} payments for ${number + 1} purchases: ${result}`);
    }
  }
  assert.equal(hasEnded, false);
  t.diagnostic(JSON.stringify(Object.fromEntries(Map.groupBy(failures, text => String(text).replaceAll(directory, '')).entries().map(([text, all]) => [text, all.length]))));

  // The disks work again. Some buyers never got a reply, and others could not note that they got one, or not remove the file of their payment.
  // Each of them asks once more. The wallet uses the payment that it has, so nobody pays twice.
  writeFileSync(rate, '0');
  const files = readdirSync(folder).filter(name => name.endsWith('.json')).map(name => join(folder, name));
  const open = files.map(path => Number(JSON.parse(readFileSync(path, 'utf8')).resource.url.split('=')[1])), longAgo = new Date(Date.now() - 100_000);
  // The wallet waits for up to 90 seconds if nobody knows whether the network gets a payment. That time is over.
  for (const path of files) utimesSync(path, longAgo, longAgo);
  for (const number of new Set([...numbers.filter(one => !done.has(one)), ...open])) assert.equal(await ask(number, 120_000), DONE, String(number));
  assert.equal(node.published.length, numbers.length);
  const purchases = readPurchases(folder), transactions = node.published.map(({ hash }) => hash);
  assert.deepEqual(purchases.filter(({ outcome }) => outcome !== 'refused').map(({ url, outcome, isOwed }) => [Number(url.split('=')[1]), outcome, isOwed]).sort(([a], [b]) => a - b), numbers.map(number => [number, 'paid', undefined]));
  assert.deepEqual(purchases.filter(({ outcome }) => outcome === 'paid').map(({ transaction }) => transaction).sort(), transactions.toSorted());
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.json')), []);
  // The shop may have noted a payment that it never sent, and the buyer has signed another one in its place. The network knows nothing of the first.
  const shopFiles = join(directory, '.runtime'), undelivered = await readUndelivered({ folder: join(shopFiles, 'facilitator'), replies: join(shopFiles, 'replies.sqlite') });
  assert.deepEqual(undelivered.filter(({ transaction, isUncertain }) => !isUncertain || transactions.includes(transaction)), []);

  // Marks of programs that could not take them away may be left. They must not hold up the next purchase.
  const from = performance.now();
  assert.deepEqual([await ask(numbers.length, 120_000), node.published.length], [DONE, numbers.length + 1]);
  assert(performance.now() - from < 30_000, readdirSync(folder).join());
});
