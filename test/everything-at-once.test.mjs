// Four buyers buy at a shop while everything breaks at random: answers of the node get
// lost, connections end in the middle, momentums come late, the node forgets a payment, and programs
// are killed. In the end every buyer has everything, and every payment was good for something.
//
// TRIAL_SECONDS and TRIAL_ITEMS make a longer trial of it.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { ROOT, asset, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const { TRIAL_SECONDS = '25', TRIAL_ITEMS = '3' } = process.env, SECONDS = Number(TRIAL_SECONDS), ITEMS = Number(TRIAL_ITEMS);
const BUYER = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
const [, , origin, name, account] = process.argv, file = name + '.txt';
const ask = createZenonFetch({ limits: { '${asset}': { day: '1000' } }, accountIndex: Number(account) });
const has = item => existsSync(file) && readFileSync(file, 'utf8').split(' ').includes(item);
for (let number = 0; number < ${ITEMS}; number += 1) while (!has(name + number)) {
  try {
    const reply = await ask(origin + '/paid?for=' + name + number, { signal: AbortSignal.timeout(100_000) });
    if ((await reply.text()).includes('Paid with Zenon')) appendFileSync(file, name + number + ' ');
  } catch { /* It asks again. */ }
  await sleep(200);
}
`;
const happens = chance => Math.random() < chance, between = (low, high) => low + Math.random() * (high - low);

test('buyers get everything that they pay for, whatever breaks meanwhile', { timeout: 420_000 }, async t => {
  const lab = await createLab(t), { node, directory, start } = lab, events = [], started = performance.now();
  const note = event => events.push(`${Math.round((performance.now() - started) / 100) / 10} s: ${event}`);
  let isCalm = false, isOver = false;
  t.after(() => { isCalm = isOver = true; });
  node.setBalance(1_000_000n);
  Object.assign(lab.settings, { ZENON_RPC_TIMEOUT_MS: '2000', ZENON_MAX_TIMEOUT_SECONDS: '6' });

  node.answerAfter(async () => {
    if (isCalm || !happens(0.03)) return;
    node.lose(1, { arrives: happens(0.5), closes: happens(0.5) });
    note('an answer of the node gets lost');
  });
  /** A line to a program. Some of its connections end after a few bytes of the answers. */
  async function openLine(target) {
    const line = createServer(client => {
      const server = connect(target, '127.0.0.1');
      let left = !isCalm && happens(0.3) ? between(0, 6_000) : Infinity;
      const end = () => { for (const socket of [client, server]) socket.destroy(); };
      for (const socket of [client, server]) socket.on('error', end).on('close', end);
      client.on('data', data => server.write(data));
      server.on('data', data => {
        client.write(data.subarray(0, left));
        left -= data.length;
        if (left > 0) return;
        note('a connection ends');
        end();
      });
    });
    await new Promise(resolve => { line.listen(0, '127.0.0.1', resolve); });
    t.after(() => line.close());
    return line.address().port;
  }
  /** Momentums come late. Meanwhile the node can start again and forget the newest block. */
  async function delayMomentums() {
    while (!isCalm) {
      await sleep(between(0, 4_000));
      const known = node.published.length;
      node.hold(true);
      for (let left = between(1, 10); left > 0 && !isCalm; left -= 1) {
        await sleep(500);
        if (happens(0.3) && node.published.length > known) note(`the node forgets ${node.published.pop().hash}`);
      }
      node.hold(false);
      node.advance(1);
    }
  }

  // Two buyers share their folder. The third one does not know of them, but it pays from the same account.
  // Only the last one has its own, so no other block ever takes the place of a payment that got stuck.
  const folders = { a: 'shared', b: 'shared', c: 'other', d: 'own' }, running = new Map();
  /**
   * Starts a program again whenever it ends, as a process manager does. The shop also ends if it cannot
   * reach its facilitator when it starts. Only a buyer is done at some time.
   */
  async function keep(name, open) {
    while (!isOver) {
      running.set(name, open());
      // A program that was killed has no code.
      const code = await running.get(name).exit;
      if (name in folders && code !== null) {
        assert.equal(code, 0, name);
        break;
      }
      await sleep(between(200, 1_000));
    }
    running.delete(name);
  }
  const [shopPort, facilitatorPort] = await Promise.all([freePort(), freePort()]);
  const ORIGIN = `https://127.0.0.1:${await openLine(shopPort)}`, FACILITATOR_PORT = String(await openLine(facilitatorPort));
  // The shop does not know that there is a line in front of it, so it needs its public address.
  const source = readFileSync(join(ROOT, 'examples/official-server.mjs'), 'utf8'), address = 'origin = `https://127.0.0.1:${port}`';
  assert(source.includes(address));
  writeFileSync(join(directory, 'package/examples/shop.mjs'), source.replace(address, `origin = '${ORIGIN}'`));
  void keep('facilitator', () => start('src/facilitator-cli.js', [], { FACILITATOR_PORT: String(facilitatorPort) }));
  void keep('shop', () => start('examples/shop.mjs', [], { ...lab.server, PORT: String(shopPort), FACILITATOR_PORT }));
  const program = join(directory, 'buyer.mjs');
  writeFileSync(program, BUYER);
  const folderOf = name => join(directory, folders[name]);
  const buyers = Promise.all(Object.keys(folders).map(async name => {
    mkdirSync(folderOf(name), { recursive: true });
    await keep(name, () => start(program, [ORIGIN, name, name === 'd' ? '1' : '0'], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, folderOf(name)));
  }));

  const delays = delayMomentums();
  let killedBuyers = 0;
  while (performance.now() < started + SECONDS * 1_000) {
    await sleep(between(1_000, 5_000));
    const names = [...running.keys()], name = names[Math.floor(between(0, names.length))];
    if (name in folders) killedBuyers += 1;
    note(`${name} is killed`);
    void running.get(name)?.kill();
  }
  isCalm = true;
  note('nothing breaks any more');
  await delays;
  await buyers;
  isOver = true;

  const purchases = [...new Set(Object.values(folders))].flatMap(folder => readPurchases(join(directory, folder, '.runtime/payments')));
  const paid = new Map(purchases.filter(({ outcome }) => outcome === 'paid').map(({ transaction, url }) => [transaction, url]));
  const story = `\n${events.join('\n')}`;
  for (const { hash } of node.published) assert(paid.has(hash), `Nobody knows what ${hash} was for${story}`);
  const wanted = Object.keys(folders).flatMap(name => Array.from({ length: ITEMS }, (_, number) => `${ORIGIN}/paid?for=${name}${number}`));
  assert.deepEqual([...new Set(node.published.map(({ hash }) => paid.get(hash)))].sort(), wanted.sort(), story);
  // Only a buyer that was killed before it could keep what it had got may buy it again.
  assert(node.published.length <= wanted.length + killedBuyers, `${node.published.length} payments for ${wanted.length} resources${story}`);
});
