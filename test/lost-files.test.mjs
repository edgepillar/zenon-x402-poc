// A shop loses its files, all or some of them, or they are broken. Our pages say what its buyers still get then, and what they do not.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { compactSales, readSales, readUndelivered } from '../src/sales.js';
import { authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { ROOT, asset, createLab, createProject, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const SOURCE = `${pathToFileURL(ROOT).href}src/`, FORGOTTEN = '402 payment_already_on_network', options = { timeout: 120_000 };

/** One of our example shops. `lose` stops it, removes a file or folder of `.runtime`, or all of them without a name, and starts it again. */
async function openShop(t, script) {
  const lab = await createLab(t), { directory, node } = lab, PORT = String(await freePort()), files = join(directory, '.runtime'), copy = join(directory, 'copy');
  node.setBalance(1_000n);
  let shop;
  const start = async () => {
    shop = lab.start(script, [], { PORT, CREDIT_REQUESTS: '3', ...lab.server });
    await shop.ready('Selling ');
  };
  await start();
  const lose = async name => {
    await shop.kill();
    // The next loss is one of the same shop.
    cpSync(files, copy, { recursive: true, force: false });
    rmSync(files, { recursive: true });
    if (name !== undefined) {
      cpSync(copy, files, { recursive: true });
      for (const end of ['', '-wal', '-shm']) rmSync(join(files, name + end), { recursive: true, force: true });
    }
    await start();
  };
  return { ...lab, lose, files, stop: () => shop.kill(), open: start, origin: `https://127.0.0.1:${PORT}`, buyer: { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath } };
}

/** Pays once for an address. Returns the hash, and a function that shows the same payment again. */
async function payOnce({ directory, settings, certPath }, url, method, payer = 'payer') {
  const ask = async (address, way, headers = {}) => new Promise((resolve, reject) => {
    request(address, { method: way, ca: readFileSync(certPath), agent: false, headers }, async reply => resolve({ reply, body: (await reply.toArray()).join('') })).once('error', reject).end();
  });
  const wallet = openZenonWallet({ limits: { [asset]: {} }, environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, payer) });
  const { reply: { headers } } = await ask(url, method), payment = await wallet.createPaymentPayload(decodeB64Json(headers['payment-required']));
  const show = async () => {
    const { reply, body } = await ask(url, method, { 'PAYMENT-SIGNATURE': encodeB64Json(payment) });
    return reply.statusCode === 200 ? JSON.parse(body) : `${reply.statusCode} ${decodeB64Json(reply.headers['payment-response']).errorMessage}`;
  };
  return { hash: payment.payload.transaction.hash, show, ask };
}

test('an old payment buys nothing from a shop that has lost the used ones, and one more reply if only the replies are lost', options, async t => {
  const shop = await openShop(t, 'examples/official-server.mjs'), { show } = await payOnce(shop, `${shop.origin}/paid`, 'GET'), first = await show();
  assert.deepEqual(await show(), first);
  for (const name of [undefined, 'facilitator']) {
    await shop.lose(name);
    assert.equal(await show(), FORGOTTEN);
  }
  await shop.lose('replies.sqlite');
  const second = await show();
  assert.notEqual(second.at, first.at);
  assert.deepEqual(await show(), second);
  assert.equal(shop.node.published.length, 1);
});

test('a used payment buys nothing after its folder became a line, also while the shop runs', options, async t => {
  const shop = await openShop(t, 'examples/official-server.mjs'), old = await payOnce(shop, `${shop.origin}/paid`, 'GET'), first = await old.show();
  const place = { folder: join(shop.files, 'facilitator'), replies: join(shop.files, 'replies.sqlite') }, before = readSales(place.folder);
  // The momentums of this network are from long ago.
  assert.deepEqual([await compactSales({ ...place, days: 99_999 }), await old.show()], [{ compacted: 0, kept: 0 }, first]);
  assert.deepEqual(await compactSales({ ...place, days: 1 }), { compacted: 1, kept: 0 });
  for (let times = 0; times < 2; times += 1) assert.equal(await old.show(), FORGOTTEN);
  assert.deepEqual([readSales(place.folder), await readUndelivered(place)], [before, []]);
  // The shop goes on selling, and has both sales in its list.
  const next = await payOnce(shop, `${shop.origin}/paid`, 'GET', 'another');
  assert.notEqual((await next.show()).at, first.at);
  assert.deepEqual([readSales(place.folder).map(({ transaction }) => transaction), shop.node.published.length], [[old.hash, next.hash], 2]);
});

test('an old payment opens its credit again if only the credits are lost', options, async t => {
  const shop = await openShop(t, 'examples/credits-server.mjs'), { privateKey } = generateKeyPairSync('ed25519');
  const { hash, show, ask } = await payOnce(shop, `${shop.origin}/credits?key=${creditKey(privateKey)}`, 'POST');
  let count = 0;
  const use = async () => {
    const url = `${shop.origin}/report?about=${count += 1}`;
    return (await ask(url, 'GET', { Authorization: authorizeCreditRequest(privateKey, { credit: hash, request: String(count), method: 'GET', url }) })).reply.statusCode;
  };
  const full = await show();
  assert.deepEqual([full, await use(), await use(), await use(), await use(), await show()], [{ credit: hash, requests: 3, left: 3 }, 200, 200, 200, 402, { ...full, left: 0 }]);
  await shop.lose('facilitator');
  assert.deepEqual([await show(), await use()], [FORGOTTEN, 402]);
  await shop.lose();
  assert.deepEqual([await show(), await use()], [FORGOTTEN, 401]);
  // The credit was used up. The seller cannot know that any more.
  await shop.lose('credits.sqlite');
  assert.deepEqual([await use(), await show(), await use()], [401, full, 200]);
});

test('a buyer gets its credit back without a new payment, or hears once that the seller has forgotten it', options, async t => {
  const shop = await openShop(t, 'examples/credits-server.mjs'), home = join(shop.directory, 'home');
  mkdirSync(home);
  const ask = async about => {
    const program = shop.start('examples/credits-client.mjs', [`${shop.origin}/credits`, `${shop.origin}/report?about=${about}`], shop.buyer, home);
    return [await (about === 'lost' ? program.failure() : program.output().then(lines => lines.at(-1).slice(0, 18))), shop.node.published.length];
  };
  assert.deepEqual([await ask('a'), await ask('b')], [['200 {"about":"a","', 1], ['200 {"about":"b","', 1]]);
  await shop.lose('credits.sqlite');
  assert.deepEqual([await ask('c'), await ask('d')], [['200 {"about":"c","', 1], ['200 {"about":"d","', 1]]);
  await shop.lose();
  const [failure, payments] = await ask('lost');
  assert.match(failure, /Stopped: The seller of the credits answered 402 payment_already_on_network\. It gives nothing for the last payment any more\. The next request buys a new credit\.\n/);
  assert.equal(payments, 1);
  assert.deepEqual([await ask('e'), await ask('f')], [['200 {"about":"e","', 2], ['200 {"about":"f","', 2]]);
});

test('a buyer who has lost the reply hears once that the seller has forgotten the payment', options, async t => {
  const shop = await openShop(t, 'examples/official-server.mjs'), folder = join(shop.directory, 'buyer'), file = join(createProject(shop.directory), 'buyer.mjs');
  writeFileSync(file, `
    import { createZenonFetch } from '${SOURCE}zenon-fetch.js';
    import { openZenonWallet } from '${SOURCE}zenon-wallet.js';
    const [, , url, folder, isLost] = process.argv, limits = { '${asset}': { day: '1000' } };
    if (isLost) openZenonWallet({ limits, folder }).reopenLast(url);
    console.log('RESULT', (await createZenonFetch({ limits, folder })(url)).status);
  `);
  const ask = async (...isLost) => {
    const output = await shop.start(file, [`${shop.origin}/paid`, folder, ...isLost], shop.buyer).output();
    return [output.at(-1), shop.node.published.length];
  };
  assert.deepEqual(await ask(), ['RESULT 200', 1]);
  await shop.lose();
  assert.deepEqual(await ask('yes'), ['RESULT 402', 1]);
  assert.deepEqual(readPurchases(folder).map(({ outcome, isOwed }) => [outcome, isOwed]), [['paid', true]]);
  assert.deepEqual(await ask(), ['RESULT 200', 2]);
});

test('one broken file does not hide the other sales, and people read what is broken and what helps', options, async t => {
  const shop = await openShop(t, 'examples/official-server.mjs'), first = await payOnce(shop, `${shop.origin}/paid`, 'GET');
  await first.show();
  const { stdout: before } = spawnSync(process.execPath, [join(ROOT, 'examples', 'sales.mjs')], { cwd: shop.directory, encoding: 'utf8' });
  assert.match(before, /\nSum: 0\.00000001 ZNN from 1 payment of 1 buyer\n$/);
  await shop.stop();
  const folder = join(shop.files, 'facilitator', first.hash.slice(0, 2), first.hash), path = join(folder, 'settlement-journal.json'), copy = join(shop.directory, 'other');
  // Another sale of this shop, which has a copy of the first one with another name.
  const other = 'b'.repeat(64);
  cpSync(folder, copy, { recursive: true });
  cpSync(copy, join(shop.files, 'facilitator', 'bb', other), { recursive: true });
  writeFileSync(path, readFileSync(path, 'utf8').slice(0, 500));
  const list = (...args) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'examples', 'sales.mjs'), ...args], { cwd: shop.directory, encoding: 'utf8' });
  for (const args of [[], ['undelivered']]) {
    const { status, stdout } = list(...args);
    assert.equal(status, 0);
    assert.match(stdout, new RegExp(`The file \\S+settlement-journal\\.json is broken, so this list does not have its payment\\. .*\\n  https://\\S+/${first.hash}\\n`));
  }
  assert.match(list().stdout, /\nSum: 0\.00000001 ZNN from 1 payment of 1 buyer\n$/);
  const broken = [];
  assert.deepEqual([readSales(join(shop.files, 'facilitator'), sale => { broken.push(sale.transaction); }).length, broken], [1, [first.hash]]);

  // The payment itself is good for nothing any more, and the shop hears why. Others work.
  await shop.open();
  assert.equal(await first.show(), '402 journal_corrupt');
  await shop.stop();
  // A broken database stops the shop with a sentence, and so does the list that needs it.
  writeFileSync(join(shop.files, 'replies.sqlite'), 'x'.repeat(5_000));
  for (const end of ['-wal', '-shm']) rmSync(join(shop.files, `replies.sqlite${end}`), { force: true });
  const sentence = /^Stopped: The file \S*replies\.sqlite is broken, for example after a power failure\. Put a copy of it back\. Without a copy, move it away\. [^\n]+\n$/;
  const { status, stderr } = list('undelivered');
  assert.equal(status, 1);
  assert.match(stderr, sentence);
  await assert.rejects(shop.open(), ({ message }) => /Stopped: The file \S*replies\.sqlite is broken/.test(message));
});

test('a buyer with a broken file spends nothing, and reads what to do', options, async t => {
  const shop = await openShop(t, 'examples/credits-server.mjs'), home = join(shop.directory, 'home'), file = join(home, '.runtime', 'credit.json');
  mkdirSync(home);
  const start = about => shop.start('examples/credits-client.mjs', [`${shop.origin}/credits`, `${shop.origin}/report?about=${about}`], shop.buyer, home);
  assert.match((await start('a').output()).at(-1), /^200 /);
  const good = readFileSync(file, 'utf8');
  for (const text of ['', good.slice(0, 60), 'null', JSON.stringify({ ...JSON.parse(good), privateKey: 'x' })]) {
    writeFileSync(file, text);
    assert.match(await start('b').failure(), /^Stopped: The file \.runtime\/credit\.json is broken, so nobody can use its credit any more\. Delete it to buy a new one\.$/m, text);
  }
  assert.equal(shop.node.published.length, 1);
  // The wallet does not know any more what it has spent, so it does not pay.
  rmSync(file);
  writeFileSync(join(home, '.runtime', 'payments', 'spending.sqlite'), 'x'.repeat(5_000));
  for (const end of ['-wal', '-shm']) rmSync(join(home, '.runtime', 'payments', `spending.sqlite${end}`), { force: true });
  assert.match(await start('c').failure(), /Stopped: The file \S*spending\.sqlite is broken, .* Without a copy, move it away\./);
  assert.equal(shop.node.published.length, 1);
});
