// One of the copies of a shop in test/several-copies.test.mjs. It answers with its own name, so
// the test sees whose reply counts.
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { X402Credits } from '../src/x402-credits.js';
import { PaidReplies } from '../src/x402-paid-replies.js';

const [, , folder, name] = process.argv;
const replies = new PaidReplies(join(folder, 'replies.sqlite')), credits = new X402Credits(join(folder, 'credits.sqlite'));

/** It takes a moment, so all copies work on the same request at the same time. */
async function work() {
  await sleep(5);
  return { body: name };
}

/** All copies wait for the same millisecond. */
function waitUntil(time) { while (Date.now() < time); }

process.on('message', async ({ at, newFiles = [], payments = [], request, authorizations = [], url }) => {
  waitUntil(at);
  for (const [index, file] of newFiles.entries()) {
    waitUntil(at + index * 20);
    new PaidReplies(join(folder, file)).close();
  }
  const answers = await Promise.all([
    ...payments.map(payment => replies.serve(payment, work, request)),
    ...authorizations.map(authorization => credits.serve({ authorization, method: 'GET', url }, work)),
  ]);
  process.send(answers.map(({ status, body }) => `${status} ${body}`));
});
process.send('ready');
