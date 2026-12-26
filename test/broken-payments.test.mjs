// Changes every field of a good payment in many ways, and the offer that it is for. A facilitator must
// refuse all of them with a reason that has a name, and still take the good one afterwards.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { x402Client } from '@x402/core/client';

import { ExactZenonScheme } from '../src/x402-exact-zenon-client-scheme.js';
import { createFacilitatorServer } from '../src/x402-facilitator-server.js';
import { createZenonFacilitatorScheme } from '../src/zenon-facilitator.js';
import { openZenonWallet } from '../src/zenon-wallet.js';
import { asset, createLab, mnemonic, network } from '../test-support/command-lab.mjs';
import { PAYEE } from '../test-support/workspace.mjs';

const read = (value, path) => path.reduce((part, name) => part[name], value);
const pathsOf = (value, path = []) => (value === null || typeof value !== 'object' ? [path] : [
  path, ...Object.keys(value).flatMap(name => pathsOf(value[name], [...path, name])),
]);

/** Values that do not belong there. Some of them are close to the right one. */
function* othersFor(value) {
  yield* [
    undefined, null, '', 0, -1, 1.5, 2 ** 53, 2 ** 64, NaN, true, [], {}, [value], { value }, '0', '-1', '1e3', '__proto__', 'constructor',
    '\u0000', '\ud800', 'x'.repeat(70_000),
  ];
  if (typeof value === 'number') yield* [value + 1, value - 1, -value, value + 0.5, String(value)];
  if (typeof value !== 'string') return;
  yield* [value.toUpperCase(), value.toLowerCase(), `${value}0`, `0${value}`, value.slice(1), value.slice(0, -1), `${value}\n`, ` ${value}`, `${value}=`];
  for (const index of [0, value.length >> 1, value.length - 1]) yield `${value.slice(0, index)}${value[index] === 'a' ? 'b' : 'a'}${value.slice(index + 1)}`;
  if (/^\d+$/.test(value)) yield* [String(BigInt(value) + 1n), Number(value)];
}

/** Copies of a value in which one field is another one, is missing or is too much. */
function* changesOf(good) {
  for (const path of pathsOf(good).filter(({ length }) => length > 0)) {
    const known = read(good, path), name = path.at(-1);
    for (const other of othersFor(known)) {
      if (JSON.stringify(other) === JSON.stringify(known)) continue;
      const changed = structuredClone(good), part = read(changed, path.slice(0, -1));
      if (other === undefined) delete part[name];
      else part[name] = other;
      yield [`${path.join('.')} = ${String(JSON.stringify(other)).slice(0, 60)}`, changed];
    }
    if (known === null || typeof known !== 'object') continue;
    const changed = structuredClone(good);
    read(changed, path).unknown = 1;
    yield [`${path.join('.')} with one field more`, changed];
  }
}

test('no changed payment is good for anything', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), problems = [];
  lab.node.setBalance(1_000n);
  const facilitator = createZenonFacilitatorScheme({
    environment: lab.settings, folder: join(lab.directory, 'facilitator'), onProblem: problem => problems.push(problem),
  });
  const wallet = openZenonWallet({ limits: { [asset]: {} }, environment: { ...lab.settings, ZENON_MNEMONIC: mnemonic }, folder: join(lab.directory, 'wallet') });
  const buyer = new x402Client().setSpendControls({ allowedAssets: [{ network, asset }] }).register(network, new ExactZenonScheme(wallet));
  const offer = { scheme: 'exact', network, asset, amount: '7', payTo: PAYEE, maxTimeoutSeconds: 20, extra: facilitator.getExtra() };
  const resource = { url: 'https://shop.example/report', description: 'A report' };
  // Extensions are not a part of the payment, so they may change.
  const { extensions, ...good } = await buyer.createPaymentPayload({ x402Version: 2, resource, accepts: [offer] });

  let number = 0;
  async function refuse(what, payment, requirements) {
    number += 1;
    const { isValid, invalidReason } = await facilitator.verify(payment, requirements), { success, errorReason } = await facilitator.settle(payment, requirements);
    assert.deepEqual([isValid, success], [false, false], what);
    for (const reason of [invalidReason, errorReason]) assert.match(reason, /^invalid_/, what);
  }
  for (const [what, changed] of changesOf(good)) await refuse(what, changed, offer);
  for (const [what, changed] of changesOf(offer)) await refuse(`the offer with ${what}`, good, changed);
  assert(number > 1_000, `${number}`);
  assert.deepEqual([problems, lab.node.published], [[], []]);
  assert.equal((await facilitator.settle(good, offer)).success, true);
});

test('a facilitator tells a mistake of its caller from its own', async t => {
  const server = createFacilitatorServer({
    getSupported: async () => { throw new Error('no network yet'); },
    verify: async () => { throw new Error('the node is away'); },
    settle: async () => { throw null; },
  });
  t.mock.method(console, 'error', () => {});
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const ask = (body, path = '/verify', method = 'POST') => new Promise((resolve, reject) => {
    const options = { host: '127.0.0.1', port: server.address().port, path, method, agent: false };
    request(options, reply => resolve(reply.resume().statusCode)).once('error', reject).end(body);
  });
  for (const body of ['', 'null', '1', '[]', '{}', '{"paymentPayload":{}}', '{"paymentPayload":{},"paymentRequirements":[]}', '{"paymentPayload":null,"paymentRequirements":{}}']) {
    assert.equal(await ask(body), 400, body);
  }
  const empty = '{"paymentPayload":{},"paymentRequirements":{}}';
  assert.equal(await ask(' '.repeat(65_536) + empty), 413);
  // None of these ends the server.
  assert.deepEqual([await ask('', '/supported', 'GET'), await ask(empty, '/settle'), await ask(empty)], [500, 500, 500]);
  assert.deepEqual([await ask('', '/settle', 'GET'), await ask(empty, '/other')], [404, 404]);
});
