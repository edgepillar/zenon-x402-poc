// Sells for a token that somebody has made. It has 18 decimals, so its amounts are much larger than those
// of ZNN. All commands take it from `ZENON_ASSET`.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { createLab, mnemonic } from '../test-support/command-lab.mjs';
import { OTHER_TOKEN } from '../test-support/synthetic-zenon-node.mjs';
import { freePort } from '../test-support/workspace.mjs';

const PRICE = `15${'0'.repeat(18)}`;

test('a shop sells for any token of the network', { timeout: 120_000 }, async t => {
  const { node, directory, start, server, certPath } = await createLab(t), PORT = String(await freePort()), url = `https://127.0.0.1:${PORT}`;
  node.setBalance(10n * BigInt(PRICE));
  const sold = { ZENON_ASSET: OTHER_TOKEN }, wallet = { ...sold, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath };
  const folder = name => {
    mkdirSync(join(directory, name));
    return join(directory, name);
  };
  const shop = folder('shop'), credits = folder('credits');
  const open = start('examples/official-server.mjs', [], { ...server, ...sold, PORT, ZENON_AMOUNT: PRICE }, shop);
  await open.ready('Selling ');
  assert((await start('examples/official-client.mjs', [`${url}/paid`, PRICE], wallet, shop).output()).includes('HTTP status: 200'));
  // The limit of a buyer is for one token only.
  assert.match(await start('examples/official-client.mjs', [`${url}/paid?again`, PRICE], { ...wallet, ZENON_ASSET: 'ZNN' }, shop).failure(), /This wallet has no limit for a token that the shop takes, or the price is higher/);
  await open.stop();
  const seller = start('examples/credits-server.mjs', [], { ...server, ...sold, PORT, ZENON_AMOUNT: PRICE }, credits);
  await seller.ready('Selling ');
  await start('examples/credits-client.mjs', [`${url}/credits`, `${url}/report?about=ZNN`, PRICE], wallet, credits).output();

  assert.deepEqual(node.published.map(({ tokenStandard, amount }) => [tokenStandard, amount]), Array(2).fill([OTHER_TOKEN, PRICE]));
  const [line] = await start('examples/wallet.mjs', ['purchases'], {}, shop).output();
  assert(line.endsWith(` paid ${PRICE} of ${OTHER_TOKEN} for ${url}/paid`), line);
  assert.equal((await start('examples/sales.mjs', [], {}, shop).output()).at(-1), `Sum: ${PRICE} of ${OTHER_TOKEN} from 1 payment of 1 buyer`);
});

test('a seller receives any token of the network', { timeout: 60_000 }, async t => {
  const { node, start } = await createLab(t, { empty: true });
  const look = env => start('examples/wallet.mjs', [], { ZENON_MNEMONIC: mnemonic, ...env }).output(), [first] = await look();
  node.give(first.slice('Address: '.length), PRICE, OTHER_TOKEN);
  assert.equal((await look()).includes('Balance: 0 ZNN and 0 QSR'), true);
  const output = await look({ ZENON_ASSET: OTHER_TOKEN });
  assert.equal(output[1], `Receiving ${PRICE} of ${OTHER_TOKEN}. This can take a minute`);
  assert.equal(node.published.length, 1);
});
