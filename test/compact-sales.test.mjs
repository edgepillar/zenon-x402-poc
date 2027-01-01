// A shop keeps a folder with three files for each payment. This makes one line of each old sale, and nobody must notice.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs, { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { PaymentJournals } from '../src/payment-journals.js';
import { closePayment, keepRefund } from '../src/refunds.js';
import { compactSales, readSales, readUndelivered, readUnusedCredits } from '../src/sales.js';
import { X402Credits } from '../src/x402-credits.js';
import { PaidReplies } from '../src/x402-paid-replies.js';
import { ROOT } from '../test-support/command-lab.mjs';
import { included, requirement, validated } from '../test-support/validated-payment.mjs';

const DAY_MS = 86_400_000, hashOf = letter => letter.repeat(64);

/** The files of a shop. `sell` notes a payment from so many days ago. */
function openShop(t) {
  const root = mkdtempSync(join(tmpdir(), 'compact-')), files = join(root, '.runtime'), folder = join(files, 'facilitator');
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(folder, { recursive: true });
  const journals = new PaymentJournals({ directory: folder, allowedRoot: root });
  async function sell(hash, days, { isSeen = true, isDelivered = true } = {}) {
    const input = validated(hash), { authorizationKey: key } = input;
    await journals.putValidated(input);
    if (isSeen) await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', included(1, Math.floor((Date.now() - days * DAY_MS) / 1_000)));
    if (isSeen && isDelivered) await journals.markDeliveryPending(key, hash, requirement);
  }
  const place = { folder, replies: join(files, 'replies.sqlite'), credits: join(files, 'credits.sqlite') };
  const lists = async () => [readSales(folder), await readUndelivered(place), await readUnusedCredits(place)];
  const folders = () => readdirSync(folder).filter(name => /^[0-9a-f]{2}$/.test(name)).flatMap(name => readdirSync(join(folder, name))).sort();
  const lines = () => readdirSync(folder).filter(name => name.startsWith('sales-')).flatMap(name => readFileSync(join(folder, name), 'utf8').trim().split('\n'));
  const show = (...args) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'examples', 'sales.mjs'), ...args], { cwd: root, encoding: 'utf8' });
  return { root, place, folder, sell, lists, folders, lines, show };
}

test('old sales become one line each, and every list stays as it was', async t => {
  const shop = openShop(t), { place, folder, sell, lists, folders, show } = shop;
  await sell(hashOf('a'), 90);
  await sell(hashOf('b'), 40);
  await sell(hashOf('1'), 40); // It went back.
  keepRefund(folder, hashOf('1'), hashOf('f'));
  await sell(hashOf('2'), 40); // Somebody has begun to send it back.
  closePayment(folder, hashOf('2'));
  await sell(hashOf('3'), 40, { isDelivered: false });
  await sell(hashOf('4'), 40, { isSeen: false });
  await sell(hashOf('5'), 40); // Its work has failed.
  await sell(hashOf('6'), 40); // A credit with requests left,
  await sell(hashOf('7'), 40); // and one without.
  await sell(hashOf('8'), 29);
  const replies = new PaidReplies(place.replies), credits = new X402Credits(place.credits);
  for (const letter of ['a', 'b', '1', '2', '8']) await replies.serve(hashOf(letter), async () => ({ body: 'kept' }));
  replies.close();
  for (const [letter, requests] of [['6', 5], ['7', 1]]) credits.open({ transaction: hashOf(letter), key: 'A'.repeat(43), requests });
  credits.cancel(hashOf('7'));
  credits.close();

  const before = await lists();
  assert.deepEqual(before.map(list => list.length), [9, 4, 1]);
  for (const days of [0, 1.5, -1, '30', undefined]) await assert.rejects(compactSales({ ...place, days }), TypeError);
  assert.equal(folders().length, 10);
  assert.deepEqual(await compactSales({ ...place, days: 30 }), { compacted: 4, kept: 4 });
  // The payment that the shop has not seen in a momentum has the time of its start, which is now.
  assert.deepEqual(folders().map(hash => hash[0]).join(''), '234568');
  assert.deepEqual(await lists(), before);
  assert.deepEqual(await compactSales({ ...place, days: 30 }), { compacted: 0, kept: 4 });
  assert.deepEqual(await compactSales({ ...place, days: 99 }), { compacted: 0, kept: 0 });
  assert.equal(shop.lines().length, 4);

  // A refund after that shows too.
  keepRefund(folder, hashOf('a'), hashOf('e'));
  assert.equal(readSales(folder)[0].refund, hashOf('e'));
  assert.equal(show('compact', '20').stdout, '1 sale older than 20 days is one line each now. All lists still have them\n4 older sales keep their folders, because the buyer can still come back for something\n');
  assert.equal(show('compact', '20').stdout.split('\n')[0], 'There is nothing to compact that is older than 20 days');
  for (const days of [[], ['0'], ['x'], ['.runtime/facilitator']]) assert.deepEqual([show('compact', ...days).status, show('compact', ...days).stderr], [1, 'Usage: node examples/sales.mjs compact <days>, for example 30\n']);
  assert.match(show().stdout, /\nSum: 0\.00000009 ZNN from 9 payments of 1 buyer, 0\.00000002 ZNN went back\n$/);
  assert.deepEqual(await compactSales({ folder: join(shop.root, 'nothing'), days: 30 }), { compacted: 0, kept: 0 });
});

test('the command asks where the replies are if it sees none', async t => {
  const { root, sell, folders, show } = openShop(t), name = join('.runtime', 'facilitator');
  await sell(hashOf('a'), 40);
  await sell(hashOf('b'), 40);
  await sell(hashOf('c'), 40, { isDelivered: false });
  const { status, stderr } = show('compact', '30');
  assert.deepEqual([status, /^This folder has no kept replies, .*\n  compact 30 \.runtime\/facilitator <replies>\nIf your shop keeps none, write "none" there\n$/.test(stderr)], [1, true], stderr);
  assert.equal(show('compact', '30', name, 'elsewhere').stderr, 'There are no replies at elsewhere\n');
  assert.equal(folders().length, 3);
  // A shop in Go has a folder, with a file for each reply. One buyer still waits for the work of the shop.
  mkdirSync(join(root, 'replies'));
  writeFileSync(join(root, 'replies', hashOf('a')), '{}');
  assert.match(show('compact', '30', name, 'replies').stdout, /^1 sale older than 30 days is one line each now\. All lists still have them\n2 older sales keep their folders/);
  assert.deepEqual(folders().map(hash => hash[0]), ['b', 'c']);
  assert.match(show('compact', '30', name, 'none').stdout, /^1 sale older .*\n1 older sale keeps its folder, because/);
  assert.deepEqual(folders().map(hash => hash[0]), ['c']);
});

test('a compaction that was stopped loses no sale and counts none twice', async t => {
  const { root, place, folder, sell, lists, folders, lines } = openShop(t), copy = join(root, 'copy');
  await sell(hashOf('a'), 40);
  await sell(hashOf('b'), 40);
  cpSync(folder, copy, { recursive: true });
  const before = await lists(), again = async expected => {
    assert.deepEqual(await lists(), before);
    assert.deepEqual(await compactSales({ ...place, days: 30 }), { compacted: expected, kept: 0 });
    assert.deepEqual([await lists(), folders(), lines().length], [before, [], 2]);
  };
  await again(2);
  // It had written its lines, and removed one folder, or only some of its files.
  cpSync(join(copy, 'aa'), join(folder, 'aa'), { recursive: true });
  cpSync(join(copy, 'bb', hashOf('b')), join(folder, `old-${hashOf('b')}`), { recursive: true });
  rmSync(join(folder, `old-${hashOf('b')}`, 'claimed'));
  await again(1);
  assert.equal(existsSync(join(folder, `old-${hashOf('b')}`)), false);
  // It had written only a part of its last line.
  const [file] = readdirSync(folder).filter(name => name.startsWith('sales-')), [first, second] = lines();
  writeFileSync(join(folder, file), `${first}\n${second.slice(0, 50)}`);
  const { transaction } = JSON.parse(second);
  cpSync(join(copy, transaction.slice(0, 2)), join(folder, transaction.slice(0, 2)), { recursive: true });
  assert.deepEqual(await lists(), before);
  assert.deepEqual(await compactSales({ ...place, days: 30 }), { compacted: 1, kept: 0 });
  assert.deepEqual([await lists(), folders()], [before, []]);
  // An empty line and one of somebody else do no harm.
  appendFileSync(join(folder, file), '\nhello\n');
  assert.deepEqual(await lists(), before);
});

test('whoever reads the list during a compaction finds every sale', async t => {
  // The folders go away after somebody has listed them, or right before somebody reads the file in one of them.
  for (const [name, isMoment] of [['readdirSync', path => path.endsWith(`${sep}aa`)], ['readFileSync', path => path.endsWith('settlement-journal.json')]]) {
    const { folder, sell, folders, show } = openShop(t), read = fs[name];
    await sell(hashOf('a'), 40);
    await sell(hashOf('b'), 40);
    const before = readSales(folder);
    let times = 0;
    fs[name] = (path, ...options) => {
      const isNow = isMoment(String(path)) && (times += 1) === 1, listed = name === 'readdirSync' ? read(path, ...options) : undefined;
      if (isNow) assert.match(show('compact', '30', join('.runtime', 'facilitator'), 'none').stdout, /^2 sales older/);
      return listed ?? read(path, ...options);
    };
    syncBuiltinESMExports();
    try { assert.deepEqual(readSales(folder), before, name); } finally {
      fs[name] = read;
      syncBuiltinESMExports();
    }
    assert.deepEqual([times > 0, folders()], [true, []]);
  }
});

test('a compaction can be killed at any moment', { timeout: 120_000 }, async t => {
  const { root, place, folder, sell, lists, folders } = openShop(t), SALES = 40, KILLS = Number(process.env.COMPACTION_KILLS ?? 8);
  for (let index = 0; index < SALES; index += 1) await sell(index.toString(16).padStart(2, '0').repeat(32), 40 + index);
  const before = await lists(), copy = join(root, 'copy'), file = join(root, 'compact.mjs');
  assert.equal(before[0].length, SALES);
  cpSync(folder, copy, { recursive: true });
  writeFileSync(file, `
    import { compactSales } from '${pathToFileURL(join(ROOT, 'src', 'sales.js')).href}';
    process.stdout.write('ready');
    await compactSales(${JSON.stringify({ ...place, days: 30 })});
  `);
  const seen = new Set();
  for (let round = 0; round < KILLS; round += 1) {
    if (folders().length === 0) {
      rmSync(folder, { recursive: true });
      cpSync(copy, folder, { recursive: true });
    }
    const program = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'inherit'] }), end = once(program, 'exit');
    await once(program.stdout, 'data');
    await sleep(round % 2 === 0 ? 5 + Math.random() * 25 : Math.random() * 60);
    program.kill('SIGKILL');
    await end;
    assert.deepEqual(await lists(), before);
    seen.add(folders().length);
  }
  t.diagnostic(`folders left after a kill: ${[...seen].sort((a, b) => a - b)}`);
  await compactSales({ ...place, days: 30 });
  assert.deepEqual([await lists(), folders()], [before, []]);
});
