import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { createLab, createProject, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const PRICE = '100000';
// After the request of the page, it asks about several topics at once and prints the replies.
const ASK = `
const replies = await Promise.all(process.argv.slice(2).map(async about => {
  try {
    const reply = await fetchWithCredit('ORIGIN/report?about=' + about), { about: topic, error } = await reply.json();
    return [reply.status, topic ?? error];
  } catch (error) { return [error.message]; }
}));
console.log('RESULT', JSON.stringify(replies));
`;

test('the program of the page buys credits when it needs them, within its limits', { timeout: 120_000 }, async t => {
  const { node, directory, certPath, server, start } = await createLab(t), project = createProject(directory);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String), origin = `https://127.0.0.1:${PORT}`;
  node.setBalance(10n * BigInt(PRICE));
  await start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const openShop = async settings => {
    const shop = start('examples/credits-server.mjs', [], { PORT, FACILITATOR_PORT, ...server, ZENON_AMOUNT: PRICE, ...settings });
    await shop.ready('Selling ');
    return shop;
  };
  // Three purchases are allowed in 24 hours.
  const [program] = programsOf('CREDITS.md', [['https://seller.example', origin], ["day: '1000000'", "day: '300000'"]]);
  writeFileSync(join(project, 'agent.mjs'), program + ASK.replace('ORIGIN', origin));
  const run = topics => start(join(project, 'agent.mjs'), topics, { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath }, project);
  const ask = async (...topics) => {
    const output = await run(topics).output();
    return JSON.parse(output.find(line => line.startsWith('RESULT ')).slice(7));
  };
  const file = join(project, 'credit.json'), kept = () => JSON.parse(readFileSync(file, 'utf8')), key = () => kept().privateKey;

  // Five requests need three credits for two requests each. One request is left over.
  let shop = await openShop({ CREDIT_REQUESTS: '2' });
  assert.deepEqual(await ask('a', 'b', 'c', 'd'), ['a', 'b', 'c', 'd'].map(about => [200, about]));
  assert.deepEqual(node.published.map(({ toAddress, amount }) => [toAddress, amount]), Array(3).fill([PAYEE, PRICE]));
  const [[refusal]] = await ask('e');
  assert.match(refusal, /The price is 100000, and 300000 of the 300000 for 24 hours/);
  await shop.stop();

  // The key of the refused purchase is good for the next one.
  const waiting = key();
  shop = await openShop({ CREDIT_REQUESTS: '1' });
  writeFileSync(join(project, 'agent.mjs'), program.replace("day: '300000'", "day: '1000000'") + ASK.replace('ORIGIN', origin));
  assert.deepEqual(await ask(), []);
  assert.deepEqual([key(), node.published.length], [waiting, 4]);
  await shop.stop();
  // A program has paid and stopped before it could keep its credit. It gets the same one again, and
  // buys another one only when nothing is left of it.
  shop = await openShop({ CREDIT_REQUESTS: '3' });
  rmSync(file);
  assert.deepEqual(await ask(), []);
  const bought = kept();
  writeFileSync(file, JSON.stringify({ privateKey: bought.privateKey }));
  assert.deepEqual(await ask('f'), [[200, 'f']]);
  assert.deepEqual([kept(), node.published.length], [bought, 5]);
  assert.deepEqual(await ask('g'), [[200, 'g']]);
  assert.equal(node.published.length, 6);
  await shop.stop();
  // A seller of empty credits gets no more than one payment.
  shop = await openShop({ CREDIT_REQUESTS: '0' });
  rmSync(file);
  assert.match(await run([]).failure(), /The seller sold a credit without requests/);
  assert.equal(node.published.length, 7);
  await shop.stop();
});
