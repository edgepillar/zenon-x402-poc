// Runs the programs of two pages as they stand there: the Express shop of
// docs/OFFICIAL_X402_SERVER.md and the buyer of docs/OFFICIAL_X402_CLIENT.md. The official
// packages have a folder of their own, because this repository does not depend on them:
//
//   npm ci --ignore-scripts --prefix test-support/official-packages
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { ROOT, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/issued-provider-native-fixture.mjs';

const PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules');
const PRICE = '100000';

/** All JavaScript of a page. `values` replaces what its reader has to fill in. */
function programOf(page, values) {
  const text = readFileSync(join(ROOT, 'docs', page), 'utf8');
  // The page tells its reader to install the versions that this test uses.
  const { dependencies } = JSON.parse(readFileSync(join(PACKAGES, '..', 'package.json'), 'utf8'));
  for (const [, name, version] of text.matchAll(/(@x402\/\w+)@([\d.]+)/g)) assert.equal(version, dependencies[name], name);
  let program = [...text.matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code).join('\n');
  for (const [shown, value] of values) {
    assert.equal(program.split(shown).length, 2, shown);
    program = program.replace(shown, value);
  }
  return program;
}

const LISTEN = `
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
const { PORT, TLS_CERT_FILE, TLS_KEY_FILE } = process.env;
createServer({ cert: readFileSync(TLS_CERT_FILE), key: readFileSync(TLS_KEY_FILE) }, app)
  .listen(Number(PORT), '127.0.0.1', () => console.log('Selling'));
`;
const PRINT = `
console.log(reply.status, await reply.text());
process.exit();
`;

test('the programs for buyers and sellers trade with each other', {
  timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official packages are not installed',
}, async t => {
  const { node, directory, certPath, server, start } = await createLab(t);
  const [PORT, FACILITATOR_PORT] = (await Promise.all([freePort(), freePort()])).map(String);
  const project = join(directory, 'project'), modules = join(project, 'node_modules');
  mkdirSync(modules, { recursive: true });
  for (const name of ['@x402', 'express']) symlinkSync(join(PACKAGES, name), join(modules, name));
  symlinkSync(ROOT, join(modules, 'zenon-x402-poc'));
  writeFileSync(join(project, 'shop.mjs'), programOf('OFFICIAL_X402_SERVER.md', [
    ['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`], ['z1...', PAYEE],
  ]) + LISTEN);
  writeFileSync(join(project, 'buyer.mjs'), programOf('OFFICIAL_X402_CLIENT.md', [
    ['https://seller.example/', `https://127.0.0.1:${PORT}/`],
  ]) + PRINT);

  node.setBalance(BigInt(PRICE));
  const facilitator = start('src/facilitator-cli.js', [], { FACILITATOR_PORT });
  await facilitator.ready('x402 facilitator listening');
  const shop = start(join(project, 'shop.mjs'), [], { PORT, ...server });
  await shop.ready('Selling');
  const buyer = start(join(project, 'buyer.mjs'), [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: certPath });
  assert.equal((await buyer.output()).includes('200 {"report":"..."}'), true);
  assert.deepEqual(node.published.map(({ toAddress, amount }) => [toAddress, amount]), [[PAYEE, PRICE]]);
});
