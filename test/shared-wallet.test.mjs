// Several programs buy with the same wallet at the same time, as the sessions of an AI agent do.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { readPurchases } from '../src/purchases.js';
import { ROOT, asset, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { freePort } from '../test-support/workspace.mjs';

// The limit for the day is exactly what the programs with one folder want to spend together.
const PROGRAM = `
import { createZenonFetch } from '${pathToFileURL(ROOT).href}src/zenon-fetch.js';
const [, , shop, name, folder, day] = process.argv, pay = createZenonFetch({ limits: { '${asset}': { day } }, folder });
for (const number of [1, 2]) console.log('RESULT', (await pay(shop + '?for=' + name + number)).status);
`;

test('programs with one wallet all get what they pay for', { timeout: 120_000 }, async t => {
  const lab = await createLab(t), { node, directory } = lab, PORT = String(await freePort()), program = join(directory, 'program.mjs');
  writeFileSync(program, PROGRAM);
  node.setBalance(1_000n);
  // Each question takes time, so the programs sign at the same moment.
  node.answerAfter(() => sleep(50));
  await lab.start('examples/official-server.mjs', [], { PORT, ...lab.server }).ready('Selling ');
  // The first two share their folder. The third one does not know of them.
  const programs = [['a', 'shared', '4'], ['b', 'shared', '4'], ['c', 'own', '2']].map(([name, folder, day]) => lab.start(
    program, [`https://127.0.0.1:${PORT}/paid`, name, join(directory, folder), day], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath },
  ).output());
  for (const output of await Promise.all(programs)) assert.deepEqual(output.filter(line => line.startsWith('RESULT')), ['RESULT 200', 'RESULT 200']);
  assert.equal(node.published.length, 6);
  const paid = ['shared', 'own'].flatMap(folder => readPurchases(join(directory, folder))).filter(({ outcome }) => outcome === 'paid');
  assert.deepEqual(paid.map(({ transaction }) => transaction).sort(), node.published.map(({ hash }) => hash).sort());
  assert.equal(new Set(paid.map(({ url }) => url)).size, 6);
});
