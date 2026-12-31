// Buyers who cheat with credits at random: they sign with other keys, for other requests and other credits, repeat old
// requests, change them, and ask two copies of a shop at the same moment. The work of the shop fails now and then, also
// in the middle of a reply, and the copies start again. Nobody may get more than their credit is good for.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { X402Credits, authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { createDice } from '../test-support/strange.mjs';

const { TRIAL_ROUNDS = '40' } = process.env, STEPS = 60, ORIGIN = 'https://shop.example';
/** What a request uses of its credit. */
const costOf = url => (new URL(url).pathname === '/y' ? 2 : 1);

test('no buyer gets more than a credit is good for', { timeout: 600_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'random-credits-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const counts = { good: 0, refused: 0, failed: 0, repeated: 0, forgotten: 0 };
  for (let round = 0; round < Number(TRIAL_ROUNDS); round += 1) {
    const seed = randomInt(2 ** 31), { roll, pick } = createDice(seed), path = join(directory, `${round}.sqlite`);
    let copies = [new X402Credits(path), new X402Credits(path)], works = 0, forgets = false;
    const keys = Array.from({ length: 3 }, () => generateKeyPairSync('ed25519').privateKey), owners = new Map();
    /** The first payment decides who has a credit and how much it is good for. */
    const open = (transaction, key, requests) => {
      const state = pick(copies).open({ transaction, key: creditKey(key), requests });
      if (!owners.has(transaction)) owners.set(transaction, { key, requests });
      const { requests: granted } = owners.get(transaction);
      assert(state.left <= granted && state.requests === granted, `seed ${seed}: ${JSON.stringify(state)}`);
    };
    for (const [index, name] of ['a', 'b'].entries()) open(name.repeat(64), keys[index], pick([1, 2, 5]));
    // Everything that somebody has signed, so that a changed request can be told from those.
    const sent = [], good = new Map(), gone = new Set(), signedRequests = new Set();
    const nameOf = ({ authorization, method, url, body }) => JSON.stringify([authorization, method, url, body]);

    /** What a buyer signs, and what they send with it. Usually both are the same. */
    function createRequest() {
      const credit = pick(['a', 'a', 'b', 'c']).repeat(64), owner = owners.get(credit)?.key ?? pick(keys);
      const signed = { credit, request: pick(['1', '2', '3', '4', '5', '6', '7']), method: pick(['GET', 'POST']), url: `${ORIGIN}${pick(['/x', '/y'])}`, body: pick(['', 'text']) };
      const request = { ...signed, signer: roll() < 0.85 ? owner : pick(keys) };
      const complete = { ...request, authorization: authorizeCreditRequest(request.signer, signed) };
      signedRequests.add(nameOf(complete));
      return complete;
    }
    function change(request) {
      const changed = { ...request };
      const what = pick(['method', 'url', 'body', 'request', 'signature']);
      if (what === 'method') changed.method = request.method === 'GET' ? 'POST' : 'GET';
      if (what === 'url') changed.url = `${request.url}?more`;
      if (what === 'body') changed.body = `${request.body}more`;
      // The parts are the credit, the id and the signature.
      const parts = request.authorization.split('.');
      if (what === 'request') changed.authorization = [parts[0], `${parts[1]}0`, parts[2]].join('.');
      if (what === 'signature') changed.authorization = [parts[0], parts[1], pick(sent).authorization.split('.')[2]].join('.');
      // By chance, it can be the same as another one that is good.
      return signedRequests.has(nameOf(changed)) ? request : { ...changed, isChanged: true };
    }
    /** The work of the shop. Each time it makes something else. */
    const work = async () => {
      works += 1;
      const text = `goods ${works}`, end = roll();
      if (roll() < 0.3) await sleep(1);
      if (end < 0.1) throw new Error('no data');
      if (end < 0.2) return { status: 503, body: 'broken' };
      if (end < 0.6) return { body: text };
      return { body: (async function* () {
        yield text.slice(0, 3);
        await sleep(1);
        if (end < 0.7) throw new Error('no more data');
        yield text.slice(3);
      })() };
    };
    async function ask(request) {
      const { authorization, method, url, body } = request;
      try {
        const reply = await pick(copies).serve({ authorization, method, url, body, cost: costOf(url) }, work);
        let text = '';
        if (Buffer.isBuffer(reply.body)) text = reply.body.toString();
        else for await (const part of reply.body) text += part;
        return { status: reply.status, text };
      } catch (error) { return { status: 500, text: error.message }; }
    }

    for (let step = 0; step < STEPS; step += 1) {
      const where = `seed ${seed}, step ${step}`;
      if (roll() < 0.05) open(pick(['a', 'b']).repeat(64), pick(keys), pick([1, 5, 100]));
      if (roll() < 0.05) {
        copies[1].close();
        copies = [new X402Credits(path), copies[0]];
      }
      if (roll() < 0.05) {
        forgets = true;
        pick(copies).forgetReplies(Date.now() + 1_000, pick([-1, 1, 3]));
      }
      const requests = Array.from({ length: pick([1, 1, 2, 4]) }, () => {
        const old = sent.length > 0 && roll() < 0.5 ? pick(sent) : createRequest();
        return sent.length > 0 && roll() < 0.3 ? change(old) : old;
      });
      const isSame = roll() < 0.4, all = isSame ? requests.map(() => requests[0]) : requests;
      const replies = await Promise.all(all.map(ask));
      for (const [index, { status, text }] of replies.entries()) {
        const request = all[index], { credit, request: id, signer, isChanged } = request;
        if (!isChanged) sent.push(request);
        if (status >= 500) counts.failed += 1;
        else if (status >= 400) counts.refused += 1;
        if (status === 410) {
          counts.forgotten += 1;
          gone.add(`${credit} ${id}`);
        }
        if (status !== 200) continue;
        assert(!gone.has(`${credit} ${id}`), `${where}: a forgotten request was served again`);
        assert.equal(isChanged, undefined, `${where}: a changed request got ${text}`);
        assert.equal(signer, owners.get(credit)?.key, `${where}: somebody else has used the credit`);
        const name = `${credit} ${id}`, content = `${request.method} ${request.url} ${request.body}`, known = good.get(name);
        counts[known === undefined ? 'good' : 'repeated'] += 1;
        good.set(name, known ?? { content, texts: new Set() });
        good.get(name).texts.add(text);
        assert.equal(good.get(name).content, content, `${where}: one id was good for two requests`);
      }
      for (const [credit, { requests: granted }] of owners) {
        const used = [...good].filter(([name]) => name.startsWith(credit)).reduce((sum, [, { content }]) => sum + costOf(content.split(' ')[1]), 0);
        assert(used <= granted, `${where}: ${used} of ${granted} requests`);
      }
    }
    // Two copies can do the same work at the same moment. Afterwards, every request has one reply.
    for (const [name, { content }] of good) {
      const [credit, request] = name.split(' '), [method, url, body] = content.split(' ');
      const signed = { credit, request, method, url, body }, authorization = authorizeCreditRequest(owners.get(credit).key, signed);
      const [one, two] = await Promise.all(copies.map(copy => copy.serve({ authorization, ...signed, cost: costOf(url) }, work)));
      assert.deepEqual([one.status, String(one.body)], [two.status, String(two.body)], `seed ${seed}: ${name}`);
      if (!forgets || one.status === 200) assert.match(String(one.body), /^goods \d+$/, `seed ${seed}: ${name}`);
      else assert.match(String(one.body), /^\{"error":"(reply_expired|no_requests_left)"\}$/, `seed ${seed}: ${name}`);
    }
    for (const copy of copies) copy.close();
  }
  t.diagnostic(JSON.stringify(counts));
  assert(Object.values(counts).every(count => count > 0), JSON.stringify(counts));
});
