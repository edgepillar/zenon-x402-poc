import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { PaymentJournals } from '../src/payment-journals.js';
import { readSales } from '../src/sales.js';
import { included, requirement, validated } from '../test-support/validated-payment.mjs';

test('each payment has its own journal and is used once, also after a restart', async t => {
  const root = mkdtempSync(join(tmpdir(), 'payment-journals-')), directory = join(root, 'facilitator');
  t.after(() => rmSync(root, { recursive: true }));
  const open = () => new PaymentJournals({ directory, allowedRoot: root }), journals = open();
  const first = validated('a1'.repeat(32)), second = validated('a2'.repeat(32));

  // A question about an unknown payment creates no file.
  assert.equal(await journals.findByTransactionHash(first.transactionHash), null);
  assert.equal(await journals.findTombstoneByTransactionHash(first.transactionHash), null);
  assert.equal(await journals.get(first.authorizationKey, first.transactionHash), null);
  assert.deepEqual(readdirSync(root), []);

  for (const input of [first, second]) await journals.putValidated(input);
  const journalsIn = prefix => readdirSync(join(directory, prefix));
  assert.deepEqual([readdirSync(directory), journalsIn('a1'), journalsIn('a2')], [['a1', 'a2', 'locks'], [first.transactionHash], [second.transactionHash]]);
  const { authorizationKey: key, transactionHash: hash } = first;
  await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', included());
  assert.equal((await journals.markDeliveryPending(key, hash, requirement)).deliveryClaimed, true);

  const later = open();
  assert.equal((await later.markDeliveryPending(key, hash, requirement)).deliveryClaimed, false);
  assert.equal((await later.putValidated(first)).deliveryState, 'DELIVERY_PENDING');
  assert.equal((await later.findByTransactionHash(second.transactionHash)).evidenceState, 'VALIDATED');
  assert.equal((await later.markDelivered(key, hash, { status: 200 })).deliveryState, 'DELIVERED');
  // The journal of one payment says nothing about the others.
  const text = readFileSync(join(directory, 'a1', hash, 'settlement-journal.json'), 'utf8');
  assert.equal(text.includes(second.transactionHash), false);
});

test('one process at a time changes a journal, and a stopped one holds nobody up for long', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'payment-journals-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const journals = new PaymentJournals({ directory, allowedRoot: directory }), input = validated('a1'.repeat(32));
  const { authorizationKey: key, transactionHash: hash } = input, lock = join(directory, 'locks', hash);
  await journals.putValidated(input);

  // Another process changes this journal. Other payments do not wait for it.
  writeFileSync(lock, '');
  let changed = false;
  const change = journals.updateEvidence(key, hash, 'SUBMISSION_ACKNOWLEDGED').then(() => { changed = true; });
  await journals.putValidated(validated('a2'.repeat(32)));
  await sleep(50);
  assert.equal(changed, false);
  rmSync(lock);
  await change;

  // A process that was stopped in the middle has left its lock, perhaps while the clock of the computer was fast.
  for (const seconds of [-11, 3_600]) {
    writeFileSync(lock, '');
    const moment = new Date(Date.now() + seconds * 1_000);
    utimesSync(lock, moment, moment);
    const { evidenceState } = await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', included(2));
    assert.equal(evidenceState, 'MOMENTUM_INCLUDED');
    assert.deepEqual(readdirSync(join(directory, 'locks')), []);
  }

  // Older news about the same momentum changes nothing, but another momentum is a contradiction.
  const { momentumEvidence } = await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', included(1));
  assert.equal(momentumEvidence.confirmationDetail.numConfirmations, 2);
  const other = included(1);
  other.confirmationDetail.momentumHash = 'f'.repeat(64);
  await assert.rejects(journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', other), { code: 'journal_momentum_evidence_invalid' });
  assert.deepEqual(readdirSync(join(directory, 'locks')), []);
});

test('a claim that could not be written down is still free', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'payment-journals-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const journals = new PaymentJournals({ directory, allowedRoot: directory }), input = validated('a1'.repeat(32));
  const { authorizationKey: key, transactionHash: hash } = input, claim = () => journals.markDeliveryPending(key, hash, requirement);
  await journals.putValidated(input);
  // The journal refuses it, as it does on a full disk.
  await assert.rejects(claim(), { code: 'journal_momentum_required' });
  await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', included());
  assert.deepEqual([(await claim()).deliveryClaimed, (await claim()).deliveryClaimed], [true, false]);
});

test('a question never writes into the journal that another process is just creating', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'payment-journals-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const journals = new PaymentJournals({ directory, allowedRoot: directory }), input = validated('a1'.repeat(32));
  const { authorizationKey: key, transactionHash: hash } = input, folder = join(directory, 'a1', hash);
  // The other process has the folder. Its file comes next, and nobody may replace it with an empty one.
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  assert.deepEqual([
    await journals.findByTransactionHash(hash), await journals.findTombstoneByTransactionHash(hash), await journals.get(key, hash),
  ], [null, null, null]);
  assert.deepEqual(readdirSync(folder), []);
  await journals.putValidated(input);
  assert.equal((await journals.findByTransactionHash(hash)).evidenceState, 'VALIDATED');
});

test('only a transaction hash selects a journal', async () => {
  const journals = new PaymentJournals({ directory: '/nowhere', allowedRoot: '/' });
  for (const hash of ['..', '../'.repeat(21) + '.', 'A1'.repeat(32), '', undefined]) {
    await assert.rejects(journals.findByTransactionHash(hash), { code: 'journal_record_invalid' });
  }
  for (const name of ['load', 'list', 'listReconciliationCandidates']) {
    await assert.rejects(journals[name](), { code: 'journal_has_no_list' });
  }
});

test('a shop sees what it has sold', async t => {
  const root = mkdtempSync(join(tmpdir(), 'sales-')), directory = join(root, '.runtime', 'facilitator');
  t.after(() => rmSync(root, { recursive: true }));
  assert.deepEqual(readSales(directory), []);
  mkdirSync(directory, { recursive: true });
  const journals = new PaymentJournals({ directory, allowedRoot: root }), noon = Date.UTC(2026, 11, 22, 12) / 1_000;
  /** A payment that a momentum contains after so many hours, or none. */
  async function pay(letter, hours, delivered, resource) {
    const input = validated(letter.repeat(64), resource), { authorizationKey: key, transactionHash: hash } = input;
    await journals.putValidated(input);
    if (hours === null) return;
    await journals.updateEvidence(key, hash, 'MOMENTUM_INCLUDED', included(1, noon + hours * 3_600));
    if (delivered) await journals.markDeliveryPending(key, hash, requirement);
  }
  await pay('b', 24, true, { url: 'https://seller.example/\u001b[2J', description: 'A report' });
  await pay('a', 1, true);
  await pay('c', 2, false);
  await pay('e', null);
  // Nothing else in this folder counts, for example a copy.
  cpSync(join(directory, 'aa'), join(directory, 'copy'), { recursive: true });

  const [{ at, ...first }, second, third, ...others] = readSales(directory);
  assert.equal(at, '2026-12-22T13:00:00.000Z');
  assert.deepEqual(first, {
    delivered: true, url: 'https://seller.example/paid', amount: '1', asset: requirement.asset, payTo: requirement.payTo,
    payer: 'z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql', transaction: 'a'.repeat(64),
  });
  assert.deepEqual([second.transaction[0], second.delivered, third.transaction[0], third.description, others], ['c', false, 'b', 'A report', []]);

  const show = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../examples/sales.mjs', import.meta.url)), ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, TZ: 'UTC' },
  }).stdout.trim().split('\n');
  assert.deepEqual(show(), [
    '2026-12-22  0.00000002 ZNN from 2 payments of 1 buyer', '2026-12-23  0.00000001 ZNN from 1 payment of 1 buyer',
    'Sum: 0.00000003 ZNN from 3 payments of 1 buyer',
  ]);
  const [line, link, ...rest] = show('2026-12-23');
  assert.equal(line, '2026-12-23 12:00:00  0.00000001 ZNN from z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql for https://seller.example/?[2J');
  assert.deepEqual([link.endsWith(`/${'b'.repeat(64)}`), rest], [true, ['Sum: 0.00000001 ZNN from 1 payment of 1 buyer']]);
  assert.equal(show('2026-12-22')[4], '  The buyer has not come back for the reply yet');
  // The shop has stopped before it saw the last payment on the network. Only the list of what is open has it.
  assert.deepEqual(show('undelivered').filter(line => line.startsWith('  ')).map(line => line.trim().replace(/^https.*\/(\w)\w{63}$/, '$1')), [
    'c', 'The buyer has not come back for the reply yet',
    'e', 'The shop has sent this payment, but has not seen it on the network. If that link shows it, the buyer has paid',
  ]);
  assert.deepEqual(show('2026-12-24', '.runtime/facilitator'), ['Nothing was sold on this day']);
  assert.deepEqual(show('elsewhere'), ['Nothing was sold yet']);
});
