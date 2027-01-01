// A shop that sells credits and the proxy of a buyer are killed at any moment, again and again. Every question gets its own answer in the end, and
// nobody pays for more credits than the questions and the kills explain.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { readPurchases } from '../src/purchases.js';
import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

const { TRIAL_KILLS = '8' } = process.env, SHARE = 5, LANES = 3;

test('killed programs lose no credit and no answer', { timeout: 120_000 + Number(TRIAL_KILLS) * 15_000 }, async t => {
  const lab = await createLab(t), [PORT, PAYING_PROXY_PORT] = (await Promise.all([freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`;
  lab.node.setBalance(1_000_000n);
  const clock = setInterval(() => lab.node.advance(1), 1_000), worked = new Map();
  t.after(() => clearInterval(clock));
  const service = createServer(async (request, response) => {
    worked.set(request.url, (worked.get(request.url) ?? 0) + 1);
    await sleep(Math.random() * 60);
    response.end(`answer to ${request.url} ${request.headers['x-paid-by']}`);
  });
  await new Promise(resolve => { service.listen(0, '127.0.0.1', resolve); });
  t.after(() => service.close());

  const programs = {
    shop: () => lab.start('examples/selling-proxy.mjs', [`http://127.0.0.1:${service.address().port}`, `${SHARE} requests=0.00000001`, 'GET /ask=credit'], { ...lab.server, PORT }),
    buyer: () => lab.start('examples/paying-proxy.mjs', ['1', '1000'], { PAYING_PROXY_PORT, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }),
  }, first = { shop: 'Selling ', buyer: 'Paying at ' }, running = {}, kills = { shop: 0, buyer: 0 };
  const open = async name => {
    running[name] = programs[name]();
    await running[name].ready(first[name]);
  };
  await Promise.all([open('shop'), open('buyer')]);
  const address = readFileSync(join(lab.directory, '.runtime', 'paying-proxy.txt'), 'utf8').trim(), reasons = {};
  let isEnding = false, asked = 0, answered = 0;
  /** Asks one question until it has its answer. */
  async function ask(question) {
    // After the time of this test, nobody must go on, or its process never ends.
    for (; ; t.signal.throwIfAborted()) {
      const outcome = await fetch(`${address}${origin}/ask?${question}`).then(async reply => [reply.status, await reply.text()], error => [error.cause?.code ?? error.message]);
      if (outcome[0] === 200) {
        assert.match(outcome[1], new RegExp(`^answer to /ask\\?${question} z1\\w{38}$`));
        return;
      }
      const reason = outcome.join(' ').replace(/\d{4,}|[0-9a-f]{64}/g, '#').slice(0, 160);
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      await sleep(200);
    }
  }
  const lanes = Array.from({ length: LANES }, async () => {
    while (!isEnding) {
      await ask(asked += 1);
      answered += 1;
    }
  });
  for (let left = Number(TRIAL_KILLS); left > 0; left -= 1) {
    await sleep(Math.random() * 3_000);
    const name = Math.random() < 0.5 ? 'shop' : 'buyer';
    kills[name] += 1;
    await running[name].kill();
    await open(name);
  }
  await sleep(2_000);
  isEnding = true;
  await Promise.all(lanes);
  const payments = lab.node.published.length, purchases = readPurchases(join(lab.directory, '.runtime', 'payments'));
  const facts = { asked, answered, payments, kills, most: Math.max(...worked.values()), reasons };
  t.diagnostic(JSON.stringify(facts));
  assert.equal(answered, asked);
  // The proxy of the buyer keeps no numbers of its requests. So each of its kills can cost the requests that were on their way.
  assert(payments <= Math.ceil((asked + LANES * kills.buyer) / SHARE), JSON.stringify(facts));
  assert.deepEqual(purchases.filter(({ isOwed }) => isOwed), []);
});
