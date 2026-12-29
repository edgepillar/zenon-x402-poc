// Several programs buy with the same wallet at the same time, as the sessions of an AI agent do.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { ROOT, asset, createLab, createProject, mnemonic } from '../test-support/command-lab.mjs';
import { openShop } from '../test-support/in-process-shop.mjs';
import { freePort } from '../test-support/workspace.mjs';

// The limit for the day is exactly what the programs with one folder want to spend together.
const PROGRAM = `
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
const [, , shop, name, folder, day] = process.argv, pay = createZenonFetch({ limits: { '${asset}': { day } }, folder });
for (const number of [1, 2]) console.log('RESULT', (await pay(shop + '?for=' + name + number)).status);
`;

test('programs with one wallet all get what they pay for', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), { node, directory } = lab, PORT = String(await freePort()), program = join(directory, 'program.mjs');
  writeFileSync(program, PROGRAM);
  node.setBalance(1_000n);
  // Each question takes time, so the programs sign at the same moment.
  node.answerAfter(() => sleep(50));
  await lab.start('examples/official-server.mjs', [], { PORT, ...lab.server }).ready('Selling ');
  // The first two share their folder. The third one does not know of them.
  const programs = [['a', 'shared', '4'], ['b', 'shared', '4'], ['c', 'own', '2']].map(([name, folder, day]) => lab.start(
    program, [`https://127.0.0.1:${PORT}/paid`, name, join(directory, folder), day], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath },
  ).output());
  for (const output of await Promise.all(programs)) assert.deepEqual(output.filter(line => line.startsWith('RESULT')), ['RESULT 200', 'RESULT 200']);
  assert.equal(node.published.length, 6);
  const paid = ['shared', 'own'].flatMap(folder => readPurchases(join(directory, folder))).filter(({ outcome }) => outcome === 'paid');
  assert.deepEqual(paid.map(({ transaction }) => transaction).sort(), node.published.map(({ hash }) => hash).sort());
  assert.equal(new Set(paid.map(({ url }) => url)).size, 6);
});

test('a purchase does not wait for the work of another seller', { timeout: 60_000 }, async t => {
  const { wallet, pay, settle, node, directory } = await openShop(t), slow = await pay('slow'), longAgo = new Date(Date.now() - 25_000);
  // This seller has the money, and works for its reply since then.
  const receipt = await settle(slow);
  assert.equal(receipt.success, true);
  utimesSync(wallet.unfinished(slow), longAgo, longAgo);
  const from = performance.now(), next = await pay('next');
  assert(performance.now() - from < 20_000);
  const { height, previousHash } = next.payload.transaction, before = slow.payload.transaction;
  assert.deepEqual([height, previousHash], [before.height + 1, before.hash]);
  await wallet.finish(next, await settle(next));
  await wallet.finish(slow, receipt);
  assert.equal(node.published.length, 2);
  assert.deepEqual(readPurchases(join(directory, 'payments')).map(({ outcome }) => outcome), ['paid', 'paid']);
});

/**
 * Our example shop with an answer to each question, and a program that asks it. The folder of the wallet is the same for everybody who asks,
 * as for the sessions of an agent at a service for AI.
 */
async function openQuestions(t, asker) {
  const lab = await createLab(t), { directory } = lab, PORT = String(await freePort()), folder = join(directory, 'shared');
  const project = createProject(directory, [join(ROOT, 'node_modules', '@x402')]), [file, shop] = ['asker.mjs', 'shop.mjs'].map(name => join(project, name));
  writeFileSync(file, asker);
  writeFileSync(shop, [
    ["'../src/", `'${pathToFileURL(ROOT).href}src/`], ['GET /paid', 'POST /paid'], ["message: 'Paid with Zenon', at: new Date().toISOString()", 'question'],
    ['const document = ', "const question = await (await import('node:stream/consumers')).text(request), document = "], ['settlement.transaction, document)', 'settlement.transaction, document, question)'],
  ].reduce((text, [from, to]) => {
    assert(text.includes(from), from);
    return text.replaceAll(from, to);
  }, readFileSync(join(ROOT, 'examples', 'official-server.mjs'), 'utf8')));
  lab.node.setBalance(1_000n);
  await lab.start(shop, [], { PORT, ...lab.server }).ready('Selling ');
  return { ...lab, folder, ask: (...args) => lab.start(file, [`https://127.0.0.1:${PORT}/paid`, folder, ...args], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }) };
}

const ASKER = `
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
import { openZenonWallet } from '${pathToFileURL(ROOT).href}src/zenon-wallet.js';
const [, , shop, folder, question, isAfterLostReply] = process.argv, limits = { '${asset}': { day: '1000' } };
// As after a restart of a program that did not get its last reply here.
if (isAfterLostReply) openZenonWallet({ limits, folder }).reopenLast(shop);
const reply = await createZenonFetch({ limits, folder })(shop, { method: 'POST', body: question });
console.log('RESULT', reply.status, await reply.text());
`;
const answerOf = async program => (await program.output()).find(line => line.startsWith('RESULT'));

test('two programs ask different things at the same address, and each gets its own answer', { timeout: 120_000 }, async t => {
  const { ask, folder, node, waitUntil } = await openQuestions(t, ASKER);
  // The first payment waits for its momentum when the second program starts.
  node.hold(true);
  const first = answerOf(ask('a'));
  await waitUntil(() => node.published.length === 1);
  const second = answerOf(ask('b'));
  await sleep(3_000);
  node.hold(false);
  assert.deepEqual(await Promise.all([first, second]), ['RESULT 200 {"question":"a"}', 'RESULT 200 {"question":"b"}']);
  assert.equal(node.published.length, 2);

  // If a program ends in the middle, the next one goes on at once with its payment.
  node.hold(true);
  const stopped = ask('c');
  await waitUntil(() => node.published.length === 3);
  await stopped.kill();
  node.hold(false);
  const from = performance.now();
  assert.equal(await answerOf(ask('c')), 'RESULT 200 {"question":"c"}');
  assert(performance.now() - from < 15_000);
  assert.equal(node.published.length, 3);
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.use')), []);

  // The reply to "c" got lost, and the next one asks for something else. The seller has done its work for "c" already, so this pays for itself.
  assert.equal(await answerOf(ask('d', 'yes')), 'RESULT 200 {"question":"d"}');
  assert.equal(node.published.length, 4);
  // For the same question, the payment is still good.
  assert.equal(await answerOf(ask('d', 'yes')), 'RESULT 200 {"question":"d"}');
  assert.equal(node.published.length, 4);
});

// It notes each answer, and goes on after the last one when it starts again.
const CROWD = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
const [, , shop, folder, name, count] = process.argv, pay = createZenonFetch({ limits: { '${asset}': { day: '1000' } }, folder }), file = name + '.txt';
for (let number = existsSync(file) ? readFileSync(file, 'utf8').split('\\n').length - 1 : 0; number < Number(count); number += 1) {
  const reply = await pay(shop + '?page=' + number % 2, { method: 'POST', body: name + number });
  appendFileSync(file, name + number + ' ' + reply.status + ' ' + await reply.text() + '\\n');
}
`;

test('a crowd of programs with one wallet gets all its answers, also if some are killed again and again', { timeout: 300_000 }, async t => {
  const { ask, directory, folder, node } = await openQuestions(t, CROWD), NAMES = ['a', 'b', 'c', 'd'], COUNT = 3, running = new Map();
  let isDone = false, kills = 0;
  const work = Promise.all(NAMES.map(async name => {
    for (let code; code !== 0;) {
      const program = ask(name, String(COUNT));
      running.set(name, program);
      code = await program.exit;
      running.delete(name);
      // It comes back at once or later. Meanwhile others can ask at the same address.
      await sleep(randomInt(1_500));
    }
  })).then(() => { isDone = true; });
  while (!isDone) {
    await sleep(randomInt(100, 1_500));
    const names = [...running.keys()];
    if (names.length === 0 || kills === 15) continue;
    await running.get(names[randomInt(names.length)]).kill();
    kills += 1;
  }
  await work;
  const answers = NAMES.map(name => readFileSync(join(directory, `${name}.txt`), 'utf8').trim().split('\n'));
  assert.deepEqual(answers, NAMES.map(name => Array.from({ length: COUNT }, (_, number) => `${name}${number} 200 {"question":"${name}${number}"}`)));
  // A program can be killed between its reply and its note, and somebody else can ask for the last thing of a killed one. Each can cost one payment.
  const count = NAMES.length * COUNT, { length } = node.published;
  t.diagnostic(`${kills} programs were killed, and ${length} payments were made for ${count} answers`);
  assert(length >= count && length <= count + kills, String(length));
  assert.deepEqual(readdirSync(folder).filter(name => /\.json$|\.use$|^turn/.test(name)), []);
});
