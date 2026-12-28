// A program can end at any moment, and a disk can be full. Each purchase here breaks a program at one
// change of its files: first at one of its first changes, then at a later one. A program that was
// killed starts again.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { ROOT, asset, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const source = name => `${pathToFileURL(ROOT).href}src/${name}`;
const programOf = (module, create, path) => `
import { ${create} } from '${source(module)}';
import { setTimeout as sleep } from 'node:timers/promises';
const origin = process.argv[2], limits = { '${asset}': { day: '1000' } };
const ask = ${create}({ limits, credits: origin + '/credits', file: '.runtime/credit.json' });
for (let left = 100; ; left -= 1) {
  let problem = 'no document';
  try { if ((await (await ask(origin + '${path}')).text()).length > 20) break; } catch (error) { problem = error; }
  // The shop starts again.
  if (left === 0) throw problem;
  await sleep(200);
}
`;
const BUYER = { shop: 'examples/official-server.mjs', program: programOf('zenon-fetch.js', 'createZenonFetch', '/paid') };
const CREDITS = { shop: 'examples/credits-server.mjs', program: programOf('zenon-credit-fetch.js', 'createZenonCreditFetch', '/report?about=ZNN') };

/**
 * Buys once for every number of a change, or for each `stride`-th one. `how` is a setting of
 * `break-at.mjs`. Returns how many changes there are.
 */
async function breakEach(t, how, { shop: shopFile, program }, breaksShop, stride) {
  const lab = await createLab(t), { node, directory, start } = lab, path = join(directory, 'buyer.mjs');
  writeFileSync(path, program);
  node.setBalance(100_000n);
  let unnoted = 0;
  for (let at = stride; ; at += stride) {
    const folder = join(directory, `purchase-${at}`), PORT = String(await freePort()), before = node.published.length;
    mkdirSync(join(folder, '.runtime'), { recursive: true });
    const broken = { [how]: String(at), NODE_OPTIONS: `--import ${pathToFileURL(join(ROOT, 'test-support/break-at.mjs')).href}` };
    const openShop = env => start(shopFile, [], { PORT, ...lab.server, ...env }, folder);
    const buy = env => start(path, [`https://127.0.0.1:${PORT}`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath, ...env }, folder);
    let shop = openShop(breaksShop ? broken : {}), isDone = false;
    const restarted = (async () => {
      await shop.ready('Selling ').catch(() => {});
      await shop.exit;
      if (isDone) return;
      shop = openShop();
      await shop.ready('Selling ');
    })();
    const from = performance.now();
    if (await buy(breaksShop ? {} : broken).exit !== 0) assert.equal(await buy().exit, 0);
    // Nobody has waited for a program that does not exist any more.
    assert(performance.now() - from < 60_000, `at the change ${at}`);
    isDone = true;
    await shop.kill();
    await restarted;
    // The buyer has what it wanted, and it has paid once.
    const purchases = readPurchases(join(folder, '.runtime/payments'));
    assert.deepEqual([node.published.length, purchases.length], [before + 1, 1], `at the change ${at}`);
    assert.equal(purchases[0].transaction, node.published.at(-1).hash);
    // On a full disk, the wallet cannot always note that it has paid. It still gives the reply to the buyer.
    if (purchases[0].outcome === 'open' && how === 'FULL_AT') unnoted += 1;
    else assert.equal(purchases[0].outcome, 'paid', `at the change ${at}`);
    // It fails to do that at two changes. If the wallet had to wait for its turn, the same change has another number in
    // the next purchase, so this can meet each of them twice.
    assert(unnoted <= 4, `${unnoted} purchases are not noted`);
    if (!existsSync(join(folder, 'broken'))) return at;
  }
}

test('a purchase survives the end of a program at any moment', { timeout: 600_000, concurrency: true }, t => Promise.all([
  t.test('the buyer', async t => { assert(await breakEach(t, 'STOP_AT', BUYER, false, 1) > 10); }),
  t.test('a buyer of credits', async t => { assert(await breakEach(t, 'STOP_AT', CREDITS, false, 1) > 10); }),
  // The shop has many changes, so this takes some of them. One is right after the payment counts as used.
  t.test('the shop', async t => { assert(await breakEach(t, 'STOP_AT', BUYER, true, 6) > 40); }),
]));

test('a purchase survives a full disk at any moment', { timeout: 600_000, concurrency: true }, t => Promise.all([
  t.test('of the buyer', async t => { assert(await breakEach(t, 'FULL_AT', BUYER, false, 1) > 7); }),
  t.test('of a buyer of credits', async t => { assert(await breakEach(t, 'FULL_AT', CREDITS, false, 1) > 10); }),
  t.test('of the shop', async t => { assert(await breakEach(t, 'FULL_AT', BUYER, true, 5) > 25); }),
]));
