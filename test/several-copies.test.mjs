// A shop can run as several processes on one computer, for example in PM2. They share the records
// of its payments. A buyer who sends the same request to all of them at the same moment must not
// get more for it than from a single one.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { x402Client } from '@x402/core/client';
import { HTTPFacilitatorClient } from '@x402/core/server';

import { X402Credits, authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { ROOT, asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { PAYEE, freePort, removeFolder } from '../test-support/workspace.mjs';

const COPIES = ['one', 'two', 'three'];

test('a payment that reaches several facilitators at the same moment succeeds once', { timeout: 120_000 }, async t => {
  const { node, directory, settings, start } = await createLab(t);
  node.setBalance(1_000n);
  const ports = (await Promise.all(COPIES.map(freePort))).map(String);
  await Promise.all(ports.map(FACILITATOR_PORT => (
    start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening')
  )));
  const facilitators = ports.map(port => new HTTPFacilitatorClient({ url: `http://127.0.0.1:${port}`, timeoutMs: 60_000 }));
  const { kinds: [{ extra }] } = await facilitators[0].getSupported();
  const wallet = openZenonWallet({
    limits: { [asset]: {} }, environment: { ...settings, ZENON_MNEMONIC: mnemonic }, folder: join(directory, 'payments'),
  });
  const buyer = new x402Client().setSpendControls({ allowedAssets: [{ network, asset }] }).register(network, new ExactZenonScheme(wallet));
  const offer = { scheme: 'exact', network, asset, amount: '1', payTo: PAYEE, maxTimeoutSeconds: 60, extra };
  for (const page of ['a', 'b', 'c', 'd']) {
    const payment = await buyer.createPaymentPayload({ x402Version: 2, resource: { url: `https://shop.example/${page}` }, accepts: [{ ...offer }] });
    const settle = facilitator => facilitator.settle(payment, offer);
    const results = [...await Promise.all(facilitators.map(settle)), ...await Promise.all(facilitators.map(settle))];
    const names = results.map(({ success, errorReason }) => (success ? 'success' : errorReason));
    const said = results.map(({ success, errorMessage }) => (success ? 'success' : errorMessage)).join();
    assert.equal(names.filter(name => name === 'success').length, 1, said);
    assert.deepEqual(names.slice(COPIES.length), Array(COPIES.length).fill('duplicate_settlement'), said);
    await wallet.finish(payment, { success: true });
  }
  assert.equal(node.published.length, 4);
});

test('facilitators that share a folder write one after the other', { timeout: 60_000 }, async t => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'several-copies-')));
  const children = COPIES.map(() => fork(join(ROOT, 'test-support/journal-copy.mjs'), [folder]));
  t.after(() => {
    for (const child of children) child.kill('SIGKILL');
    return removeFolder(folder);
  });
  const answer = child => new Promise(resolve => { child.once('message', resolve); });
  await Promise.all(children.map(answer));
  for (let index = 0; index < 40; index += 1) {
    const answers = Promise.all(children.map(answer));
    for (const child of children) child.send(index.toString(16).padStart(64, '0'));
    assert.deepEqual((await answers).sort(), ['duplicate', 'duplicate', 'success']);
  }
});

test('copies of a shop give one reply for each payment, and charge each request once', { timeout: 60_000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'several-copies-')), url = 'https://shop.example/report';
  const children = COPIES.map(name => fork(join(ROOT, 'test-support/shop-copy.mjs'), [folder, name]));
  t.after(() => {
    for (const child of children) child.kill('SIGKILL');
    return removeFolder(folder);
  });
  const answer = child => new Promise((resolve, reject) => {
    child.once('message', resolve).once('exit', code => reject(new Error(`A copy ended with ${code}`)));
  });
  await Promise.all(children.map(answer));
  /** Every copy gets its part at the same moment. Returns the answers of each one. */
  function ask(partOf) {
    const at = Date.now() + 100;
    return Promise.all(children.map((child, copy) => {
      child.send({ at, url, ...partOf(COPIES[copy]) });
      return answer(child);
    }));
  }
  const numbers = Array.from({ length: 12 }, (_, index) => index);
  const [payments, contested] = ['a', 'b'].map(prefix => numbers.map(index => prefix + index.toString(16).padStart(63, '0')));

  // Copies that start together also create their files together.
  await ask(() => ({ newFiles: Array.from({ length: 20 }, (_, index) => `new-${index}.sqlite`) }));

  const [paid, ...others] = await ask(() => ({ payments }));
  assert.equal(paid.every(reply => reply.startsWith('200 ')), true, paid.join());
  for (const same of others) assert.deepEqual(same, paid);

  // The same payment for another request at each copy: only one of them gives its reply.
  const given = await ask(name => ({ payments: contested, request: name }));
  for (const index of numbers) {
    const wanted = COPIES.map((name, copy) => (given[copy][index] === `200 ${name}` ? 'paid' : given[copy][index]));
    assert.deepEqual(wanted.sort(), [...Array(2).fill('409 {"error":"payment_used_for_another_request"}'), 'paid']);
  }

  // All copies get the first twelve requests, and each one twelve of its own. The credit has only twenty.
  const { privateKey } = generateKeyPairSync('ed25519'), credit = 'c'.repeat(64), requests = 20;
  const credits = new X402Credits(join(folder, 'credits.sqlite')), account = { transaction: credit, key: creditKey(privateKey), requests };
  credits.open(account);
  const asked = name => ['shared', name].flatMap(owner => numbers.map(index => `${owner}-${index}`));
  const served = await ask(name => ({
    authorizations: asked(name).map(request => authorizeCreditRequest(privateKey, { credit, request, url })),
  }));
  const shared = served.map(replies => replies.slice(0, numbers.length));
  for (const same of shared.slice(1)) assert.deepEqual(same, shared[0]);
  const charged = new Set(COPIES.flatMap((name, copy) => asked(name).filter((_, index) => served[copy][index].startsWith('200 '))));
  assert.equal(charged.size, requests);
  assert.equal(credits.open(account).left, 0);
  credits.close();
});
