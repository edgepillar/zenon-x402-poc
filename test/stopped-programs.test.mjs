// A program can end at any moment. Each purchase here kills one right before a change of its files and
// starts it again: first before one of its first changes, then before a later one.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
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

/** Buys once for every number of a change, or for each `stride`-th one. Returns how many changes there are. */
async function stopEach(t, { shop: shopFile, program }, stopsShop, stride) {
  const lab = await createLab(t), { node, directory, start } = lab, path = join(directory, 'buyer.mjs');
  writeFileSync(path, program);
  node.setBalance(100_000n);
  for (let at = stride; ; at += stride) {
    const folder = join(directory, `purchase-${at}`), PORT = String(await freePort()), before = node.published.length;
    mkdirSync(join(folder, '.runtime'), { recursive: true });
    const stop = { STOP_AT: String(at), NODE_OPTIONS: `--import ${pathToFileURL(join(ROOT, 'test-support/stop-at.mjs')).href}` };
    const openShop = env => start(shopFile, [], { PORT, ...lab.server, ...env }, folder);
    const buy = env => start(path, [`https://127.0.0.1:${PORT}`], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath, ...env }, folder);
    let shop = openShop(stopsShop ? stop : {}), wasKilled = false, isDone = false;
    const restarted = (async () => {
      await shop.ready('Selling ').catch(() => {});
      // A program that was killed has no code.
      if (await shop.exit !== null || isDone) return;
      wasKilled = true;
      shop = openShop();
      await shop.ready('Selling ');
    })();
    const first = buy(stopsShop ? {} : stop);
    if (await first.exit === null) {
      wasKilled = true;
      assert.equal(await buy().exit, 0);
    }
    isDone = true;
    await shop.kill();
    await restarted;
    // The buyer has what it wanted, and it has paid once.
    assert.deepEqual(readPurchases(join(folder, '.runtime/payments')).map(({ outcome, transaction }) => [outcome, transaction]), [
      ['paid', node.published.at(-1).hash],
    ], `before the change ${at}`);
    assert.equal(node.published.length, before + 1, `before the change ${at}`);
    if (!wasKilled) return at;
  }
}

test('a purchase survives the end of a program at any moment', { timeout: 600_000, concurrency: true }, t => Promise.all([
  t.test('the buyer', async t => { assert(await stopEach(t, BUYER, false, 1) > 10); }),
  t.test('a buyer of credits', async t => { assert(await stopEach(t, CREDITS, false, 1) > 10); }),
  // The shop has many changes, so this takes some of them. One is right after the payment counts as used.
  t.test('the shop', async t => { assert(await stopEach(t, BUYER, true, 6) > 40); }),
]));
