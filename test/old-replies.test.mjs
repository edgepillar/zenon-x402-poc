// A shop that runs for months must not fill its disk, and must not stand still while it cleans up.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { X402Credits, authorizeCreditRequest, creditKey } from '../src/x402-credits.js';
import { PaidReplies, forgetOldReplies } from '../src/x402-paid-replies.js';

const HOUR_MS = 3_600_000, url = 'https://shop.example/report', credit = 'a'.repeat(64), { privateKey } = generateKeyPairSync('ed25519');

test('a shop forgets old replies by itself, in small steps', { timeout: 60_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'old-replies-')), replies = new PaidReplies(join(directory, 'replies.sqlite')), credits = new X402Credits(join(directory, 'credits.sqlite'));
  t.after(() => rmSync(directory, { recursive: true }));
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  credits.open({ transaction: credit, key: creditKey(privateKey), requests: 1_000 });
  let served = 0;
  const work = async () => ({ body: `reply ${served += 1}` }), pay = name => replies.serve(name, work), use = request => credits.serve({ authorization: authorizeCreditRequest(privateKey, { credit, request, url }), method: 'GET', url }, work);
  const statuses = async name => [(await pay(name)).status, (await use(name)).status];
  for (let index = 0; index < 120; index += 1) await Promise.all([pay(`old ${index}`), use(`old-${index}`)]);
  t.mock.timers.tick(10 * HOUR_MS);
  await Promise.all([pay('new'), use('new')]);

  // Nothing is old enough yet.
  let stop = forgetOldReplies(11, { replies, credits });
  await sleep(50);
  assert.deepEqual([(await pay('old 0')).status, (await use('old-0')).status], [200, 200]);
  const steps = t.mock.method(credits, 'forgetReplies');
  t.mock.timers.tick(2 * HOUR_MS);
  while (steps.mock.callCount() < 3 || steps.mock.calls.at(-1).result === 50) await sleep(5);
  assert.deepEqual(steps.mock.calls.slice(0, 3).map(({ result }) => result), [50, 50, 20]);
  for (const index of [0, 60, 119]) assert.deepEqual([(await pay(`old ${index}`)).status, (await use(`old-${index}`)).status], [410, 410]);
  assert.deepEqual([await statuses('new'), served], [[200, 200], 242]);
  stop();

  // After its end, it leaves the files alone. A failure is no end of the shop.
  stop = forgetOldReplies(1, { replies, credits });
  stop();
  const lines = t.mock.method(console, 'error', () => {}), calls = steps.mock.callCount();
  t.mock.timers.tick(5 * HOUR_MS);
  assert.equal(steps.mock.callCount(), calls);
  replies.close();
  credits.close();
  forgetOldReplies(1, { replies, credits })();
  await sleep(20);
  assert.match(lines.mock.calls[0].arguments[0], /^Old replies stay for now: /);
  // A shop without credits.
  const others = new PaidReplies(join(directory, 'others.sqlite'));
  await others.serve('one', work);
  t.mock.timers.tick(2 * HOUR_MS);
  forgetOldReplies(1, { replies: others })();
  await sleep(20);
  assert.equal((await others.serve('one', work)).status, 410);
  others.close();
});
