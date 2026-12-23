// Runs the programs of the pages about x402 as they stand there: the Express shop of
// docs/OFFICIAL_X402_SERVER.md with the buyer of docs/OFFICIAL_X402_CLIENT.md, and the paid
// tool of docs/PAID_MCP_TOOLS.md with its agent. It also checks our types with theirs. The
// official packages have a folder of their own, because this repository does not depend on
// them:
//
//   npm ci --ignore-scripts --prefix test-support/official-packages
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { ROOT, createLab, mnemonic } from '../test-support/command-lab.mjs';
import { PAYEE, createWorkspace, freePort } from '../test-support/issued-provider-native-fixture.mjs';

const FOLDER = join(ROOT, 'test-support', 'official-packages'), PACKAGES = join(FOLDER, 'node_modules');
const PRICE = '100000';
const options = { timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official packages are not installed' };

/** The programs of a page. `values` replaces what its reader has to fill in. */
function programsOf(page, values) {
  const text = readFileSync(join(ROOT, 'docs', page), 'utf8');
  // The page tells its reader to install the versions that this test uses.
  const { dependencies } = JSON.parse(readFileSync(join(FOLDER, 'package.json'), 'utf8'));
  for (const [, name, version] of text.matchAll(/(@x402\/\w+)@([\d.]+)/g)) assert.equal(version, dependencies[name], name);
  for (const [shown] of values) assert.equal(text.includes(shown), true, shown);
  return [...text.matchAll(/```js\n([\s\S]*?)```/g)]
    .map(([, code]) => values.reduce((program, [shown, value]) => program.replaceAll(shown, value), code));
}

async function officialMcp() {
  const load = path => import(join(PACKAGES, '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client', path));
  return { ...await load('index.js'), ...await load('stdio.js') };
}

/** The project of a reader, with all packages. */
function createProject(directory) {
  const project = join(directory, 'project'), modules = join(project, 'node_modules');
  mkdirSync(modules, { recursive: true });
  for (const name of readdirSync(PACKAGES)) if (!name.startsWith('.')) symlinkSync(join(PACKAGES, name), join(modules, name));
  symlinkSync(ROOT, join(modules, 'zenon-x402-poc'));
  return project;
}

/** Such a project next to a facilitator. */
async function openProject(t) {
  const lab = await createLab(t), FACILITATOR_PORT = String(await freePort());
  lab.node.setBalance(10n * BigInt(PRICE));
  await lab.start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  const project = createProject(lab.directory);
  return {
    ...lab,
    folder: project,
    facilitator: ['127.0.0.1:8403', `127.0.0.1:${FACILITATOR_PORT}`],
    write(name, ...parts) { writeFileSync(join(project, name), parts.join('\n')); },
    start: (name, env) => lab.start(join(project, name), [], env, project),
    /** What an agent or a buyer prints. It paid the price of the page once. */
    async purchase(name) {
      const buyer = lab.start(join(project, name), [], { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath }, project);
      const before = lab.node.published.length, output = await buyer.output();
      assert.deepEqual(lab.node.published.slice(before).map(({ toAddress, amount }) => [toAddress, amount]), [[PAYEE, PRICE]]);
      return output;
    },
  };
}

const LISTEN = `
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
const { PORT, TLS_CERT_FILE, TLS_KEY_FILE } = process.env;
createServer({ cert: readFileSync(TLS_CERT_FILE), key: readFileSync(TLS_KEY_FILE) }, app)
  .listen(Number(PORT), '127.0.0.1', () => console.log('Selling'));
`;

test('the programs for buyers and sellers trade with each other', options, async t => {
  const project = await openProject(t), PORT = String(await freePort());
  project.write('shop.mjs', ...programsOf('OFFICIAL_X402_SERVER.md', [project.facilitator, ['z1...', PAYEE]]), LISTEN);
  await project.start('shop.mjs', { PORT, ...project.server }).ready('Selling');
  const buyers = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/', `https://127.0.0.1:${PORT}/`]]);
  assert.equal(buyers.length, 2);
  for (const [index, buyer] of buyers.entries()) {
    project.write(`buyer-${index}.mjs`, buyer, 'console.log(reply.status, await reply.text());\nprocess.exit();');
    assert.equal((await project.purchase(`buyer-${index}.mjs`)).includes('200 {"report":"..."}'), true);
  }
});

test('the agent buys a call of the paid tool', options, async t => {
  const project = await openProject(t);
  const [tools, agent] = programsOf('PAID_MCP_TOOLS.md', [project.facilitator, ["'z1...'", `'${PAYEE}'`]]);
  project.write('tools.mjs', tools);
  project.write('agent.mjs', agent);
  assert.equal((await project.purchase('agent.mjs')).includes('All about Zenon'), true);
});

test('an ordinary MCP client pays through the proxy until the limit of the day', options, async t => {
  const { Client, StdioClientTransport } = await officialMcp();
  const project = await openProject(t);
  const [tools, , proxy] = programsOf('PAID_MCP_TOOLS.md', [project.facilitator, ["'z1...'", `'${PAYEE}'`]]);
  project.write('tools.mjs', tools);
  // The wallet may buy two calls a day.
  project.write('proxy.mjs', proxy.replace("day: '1000000'", "day: '200000'"));
  const client = new Client({ name: 'ordinary', version: '1.0.0' }), disturbances = [];
  client.onerror = error => { disturbances.push(error.message); };
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['proxy.mjs', process.execPath, 'tools.mjs'], cwd: project.folder,
    env: { ...project.settings, ZENON_MNEMONIC: mnemonic }, stderr: 'ignore',
  }));
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), ['report']);
  const call = async about => (await client.callTool({ name: 'report', arguments: { about } })).content.map(({ text }) => text);
  const replies = await Promise.all(['one', 'two'].map(call));
  assert.deepEqual(replies, ['one', 'two'].map((about, index) => [`All about ${about}`, `Paid with ${project.node.published[index].hash}`]));
  await assert.rejects(call('three'), /The price is 100000, and 200000 of the 200000 for 24 hours are already spent or reserved/);
  assert.equal(project.node.published.length, 2);
  // Nothing but the protocol comes through the pipe.
  assert.deepEqual(disturbances, []);
});

test('TypeScript programs can use the same modules', options, async t => {
  const project = createProject(createWorkspace(t).directory);
  copyFileSync(join(FOLDER, 'types.ts'), join(project, 'types.ts'));
  writeFileSync(join(project, 'package.json'), '{ "type": "module" }');
  // The links have to count as one installation, where all packages share the official types.
  const { stdout, status } = spawnSync(process.execPath, [
    'node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2024', '--types', 'node',
    '--preserveSymlinks', 'types.ts',
  ], { cwd: project, encoding: 'utf8' });
  assert.deepEqual([stdout, status], ['', 0]);
  // The types name everything that the modules export, and nothing else.
  const program = readFileSync(join(FOLDER, 'types.ts'), 'utf8');
  for (const [, name] of program.matchAll(/zenon-x402-poc\/src\/([\w-]+)\.js/g)) {
    const text = readFileSync(join(ROOT, 'src', `${name}.d.ts`), 'utf8'), module = await import(join(ROOT, 'src', `${name}.js`));
    const declared = [...text.matchAll(/^export (?:class|function) (\w+)/gm)].map(([, exported]) => exported);
    assert.deepEqual(declared.sort(), Object.keys(module).sort(), name);
  }
});
