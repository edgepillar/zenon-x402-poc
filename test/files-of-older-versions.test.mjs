// A shop and a wallet go on with the files that an older version has left. These are from the version of 23 December
// 2026 (0241feb2). On a practice network, it sold a document and four requests to the wallet of the tests, which has
// used two of them. The private key in them is only for this credit. Do not make the file anew when a test here
// fails: a version that cannot read it also fails for every shop that runs already.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

import { readPurchases } from '../src/purchases.js';
import { readSales } from '../src/sales.js';
import { X402Credits, authorizeCreditRequest } from '../src/x402-credits.js';
import { PaidReplies } from '../src/x402-paid-replies.js';
import { createZenonFacilitator } from '../src/zenon-facilitator.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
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
