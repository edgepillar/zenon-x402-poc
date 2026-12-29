// A shop and a wallet go on with the files that an older version has left. These are from the version of 23 December
// 2026 (0241feb2). On a practice network, it sold a document and four requests to the wallet of the tests, which has
// used two of them. The private key in them is only for this credit. Do not make the file anew when a test here
// fails: a version that cannot read it also fails for every shop that runs already.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { readPurchases } from '../src/purchases.js';
import { keepRefund } from '../src/refunds.js';
import { readSales, readUndelivered } from '../src/sales.js';
import { X402Credits, authorizeCreditRequest } from '../src/x402-credits.js';
import { PaidReplies } from '../src/x402-paid-replies.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { ROOT, createLab } from '../test-support/command-lab.mjs';
import { removeFolder } from '../test-support/workspace.mjs';

const FILES = JSON.parse(readFileSync(new URL('./fixtures/files-of-2026-12-23.json', import.meta.url), 'utf8'));
const DOCUMENT = 'f19f52ff32abdebc50ba03ee67e807e83d4da0a1f60b13854e2694112fb02159', CREDIT = '899ce03d9594820ac6077490f5e938a8bc617d7ca630efef1e9a3bb459fc5872';

function openFolder(t) {
  const folder = mkdtempSync(join(tmpdir(), 'older-version-'));
  t.after(() => removeFolder(folder));
  for (const [name, content] of Object.entries(FILES)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), gunzipSync(Buffer.from(content, 'base64')), { mode: 0o600 });
  }
  return folder;
}

test('the lists of sales and of purchases still have what an older version wrote', t => {
  const folder = openFolder(t), short = ({ transaction, amount, payer }) => [transaction, String(amount), payer];
  const expected = [DOCUMENT, CREDIT].map(transaction => [transaction, '100000', 'z1qpqc8a473rn25e7fn9qs7eswkdl240d4c742ql']);
  assert.deepEqual(readSales(join(folder, 'facilitator')).map(short), expected);
  const purchases = readPurchases(join(folder, 'payments'));
  assert.deepEqual(purchases.map(({ outcome, transaction }) => [outcome, transaction]), [['paid', DOCUMENT], ['paid', CREDIT]]);
  assert.deepEqual(purchases.map(({ url }) => new URL(url).pathname), ['/paid', '/credits']);
});

test('a buyer still gets the reply that an older version kept', async t => {
  const replies = new PaidReplies(join(openFolder(t), 'replies.sqlite'));
  const { status, body } = await replies.serve(DOCUMENT, () => assert.fail('The shop works again'));
  replies.close();
  assert.deepEqual([status, JSON.parse(body)], [200, { message: 'Paid with Zenon', at: '2026-12-28T22:31:39.578Z' }]);
});

test('a credit of an older version keeps the requests that are left', async t => {
  const folder = openFolder(t), { privateKey, credit } = JSON.parse(readFileSync(join(folder, 'credit.json'), 'utf8')), credits = new X402Credits(join(folder, 'credits.sqlite'));
  assert.equal(credit, CREDIT);
  const ask = request => {
    const content = { method: 'GET', url: 'https://127.0.0.1:8432/report?about=three', body: '' };
    return credits.serve({ ...content, authorization: authorizeCreditRequest(privateKey, { credit, request, ...content }) }, () => ({ body: request }));
  };
  const replies = [];
  for (const request of ['three', 'four', 'five']) replies.push(await ask(request));
  credits.close();
  assert.deepEqual(replies.map(({ status, body }) => [status, String(body)]), [[200, 'three'], [200, 'four'], [402, '{"error":"no_requests_left"}']]);
});

test('a payment that an older version has used does not count again', async t => {
  const folder = openFolder(t), lab = await createLab(t), lines = readFileSync(join(folder, 'payments', 'purchases.jsonl'), 'utf8').trim().split('\n');
  const { payment } = JSON.parse(lines[0]), settle = folder => createZenonFacilitator({ environment: lab.settings, folder }).settle(payment, payment.accepted);
  assert.equal(payment.payload.transaction.hash, DOCUMENT);
  const receipt = await settle(join(folder, 'facilitator'));
  assert.deepEqual([receipt.success, receipt.errorReason], [false, 'duplicate_settlement'], JSON.stringify(receipt));
  assert.equal(lab.node.published.length, 0);
});

test('a shop finds the payments for which it has delivered nothing', async t => {
  const folder = openFolder(t), files = { folder: join(folder, 'facilitator'), replies: join(folder, 'replies.sqlite'), credits: join(folder, 'credits.sqlite') };
  const open = async (some = {}) => (await readUndelivered({ ...files, ...some })).map(({ transaction }) => transaction), none = 'nothing';
  // One payment has its reply, and the other one its credit.
  assert.deepEqual([await open(), await open({ credits: none })], [[], [CREDIT]]);
  // The older sale is from before this shop kept anything. Nobody knows what became of it, so the seller must not send the money back.
  assert.deepEqual(await open({ replies: none }), []);
  // A shop in Python has another table, and one in Go a file for each reply.
  const python = join(folder, 'python.sqlite'), go = join(folder, 'go'), table = new DatabaseSync(python);
  table.exec('CREATE TABLE replies (payment TEXT PRIMARY KEY, reply TEXT NOT NULL)');
  table.prepare('INSERT INTO replies VALUES (?, ?)').run(DOCUMENT, '{}');
  table.close();
  mkdirSync(go);
  writeFileSync(join(go, DOCUMENT), '{}');
  assert.deepEqual([await open({ replies: python, credits: none }), await open({ replies: go, credits: none })], [[CREDIT], [CREDIT]]);
  await assert.rejects(open({ replies: files.credits }), { code: 'no_replies' });
  // Without both files, nobody knows more than the facilitator.
  assert.deepEqual(await open({ replies: none, credits: none }), []);
  // The work of a new sale failed, so nothing is kept. After a refund, it is not open any more.
  const [path] = readdirSync(files.folder, { recursive: true }).filter(name => name.endsWith(join(DOCUMENT, 'settlement-journal.json'))).map(name => join(files.folder, name));
  const journal = JSON.parse(readFileSync(path, 'utf8'));
  for (const { momentumEvidence } of Object.values(journal.records)) momentumEvidence.confirmationDetail.momentumTimestamp = Math.floor(Date.now() / 1_000);
  writeFileSync(path, JSON.stringify(journal));
  const database = new DatabaseSync(files.replies);
  database.exec('DELETE FROM paid_replies');
  database.close();
  assert.deepEqual([await open(), await open({ credits: none })], [[DOCUMENT], [DOCUMENT]]);
  const place = join(folder, 'shop');
  mkdirSync(place);
  symlinkSync(folder, join(place, '.runtime'), 'junction');
  const show = () => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'examples', 'sales.mjs'), 'undelivered'], { cwd: place, encoding: 'utf8' }).stdout;
  assert.match(show(), new RegExp(`^20.* 0\\.001 ZNN from z1\\w+ for https://127\\.0\\.0\\.1:8402/paid\\n  https://.*/${DOCUMENT}\\n  The shop keeps no reply for it, so its work has failed or still runs\\nSum: 0\\.001 ZNN from 1 payment of 1 buyer\\n.*refund <transaction>\\n$`));
  keepRefund(files.folder, DOCUMENT, 'a'.repeat(64));
  assert.equal(show(), 'No payment without a reply was found\n');
});
