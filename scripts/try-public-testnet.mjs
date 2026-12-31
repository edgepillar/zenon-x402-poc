// Pays with coins in every way that this repository offers, on the public testnet.
//
//   npm ci --ignore-scripts --prefix test-support/official-packages
//   node scripts/try-public-testnet.mjs
//   node scripts/try-public-testnet.mjs 8 12
//
// The tests use a synthetic node. This command runs the programs of the pages against the real
// network, for example after a reset of the testnet. It uses the wallet and the certificate of
// examples/first-payment.mjs, so run that one first. The first account of the wallet buys and the
// second one sells, so the coins stay yours. The third and the fourth help in one way. A run takes about ten minutes. Numbers choose some of
// the ways.
//
// The official packages for Python and Go are optional. The headers of
// test/official-python.test.mjs and test/official-go.test.mjs say how to install them. The record
// is in `.runtime/public-testnet/<time>/results.json`.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { startLocalHttps } from '../src/local-https.js';
import { readPurchases } from '../src/purchases.js';
import { ZenonTestWallet, showCoins } from '../src/zenon-test-wallet.js';
import { selectOperatorTrustedExecutionPolicy } from '../src/zenon/operator-trusted-execution-policy-selector.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';
import { ROOT, createProject, createStarter, programsOf } from '../test-support/command-lab.mjs';
import { reasonOf } from '../test-support/reason.mjs';
import { freePort } from '../test-support/workspace.mjs';
import { LISTEN, SHOW, SHOW_PARTS, TOOL_SERVER, axiosBuyer, honoAndFastify, mcpClient } from '../test-support/programs.mjs';

const EXPLORER = 'https://explorer.testnet.zenon.info/transaction/';
const PRICE = '100000', ENOUGH_QSR = 1_200_000_000n; // The Plasma of one payment.
const PATIENCE_MS = 8 * 60_000; // One way to pay has to work in this time.
const PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules');
const PYTHON = join(ROOT, 'test-support', 'official-python', '.venv', 'bin', 'python');
const GO = join(ROOT, 'test-support', 'official-go');

// The SDK writes a few lines for each connection. Only our own lines matter here.
const print = console.log.bind(console);
console.log = () => {};

const first = name => resolve('.runtime', 'first-payment', name);
if (!existsSync(first('wallet.txt')) || !existsSync(first('tls-cert.pem'))) {
  print('Run "node examples/first-payment.mjs" first. This command uses its wallet.');
  process.exit(1);
}
const versionOf = file => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
const { dependencies: { '@x402/core': WANTED } } = versionOf(join(PACKAGES, '..', 'package.json'));
if (versionOf(join(PACKAGES, '@x402', 'core', 'package.json')).version !== WANTED) {
  print(`Install version ${WANTED} of the official packages first: npm ci --ignore-scripts --prefix test-support/official-packages`);
  process.exit(1);
}

const environment = publicTestnetSettings(process.env);
const { policy, chainProfile, rpcUrl = environment.ZENON_RPC_URL } = selectOperatorTrustedExecutionPolicy(environment);
const network = Object.fromEntries(Object.entries(environment).filter(([name]) => (
  name === 'PAYMENT_MODE' || (name.startsWith('ZENON_') && name !== 'ZENON_MNEMONIC')
)));
const mnemonic = readFileSync(first('wallet.txt'), 'utf8').trim();
const [buyer, seller, ...helpers] = [0, 1, 2, 3].map(accountIndex => new ZenonTestWallet({ mnemonic, accountIndex, policy, chainProfile, rpcUrl }));

const folder = resolve('.runtime', 'public-testnet', new Date().toISOString().replace(/[:.]/g, '-'));
mkdirSync(folder, { recursive: true, mode: 0o700 });
const packages = readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name));
/** Each way has a project of its own, with its own wallet folder and limits. */
let project;
const inProject = name => join(project, name);
const write = (name, ...parts) => writeFileSync(inProject(name), parts.join('\n'));
function openProject(name) {
  project = createProject(join(folder, name), packages);
  write('network.env', ...Object.entries(network).map(([key, value]) => `${key}=${value}`));
}

const ends = [], end = () => { while (ends.length > 0) ends.pop()(); };
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => {
    end();
    process.exit(code);
  });
}
const starter = createStarter({ home: ROOT, settings: network, atEnd: stop => ends.push(stop), onError: () => {} });
const start = (file, args, env) => starter(file, args, env, project);
const TLS = { TLS_CERT_FILE: first('tls-cert.pem'), TLS_KEY_FILE: first('tls-key.pem') };
const WALLET = { ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: TLS.TLS_CERT_FILE };
const pageOf = (page, ...values) => programsOf(page, [["'z1...'", `'${seller.address}'`], ...values]);

/** Asks the node itself about a block, with a connection of its own. One lost answer must not make a payment look bad. */
async function findBlock(hash) {
  for (let left = 4; ; left -= 1) {
    try { return await askForBlock(hash); } catch (error) { if (left === 0) throw error; }
    await sleep(3_000);
  }
}

async function askForBlock(hash) {
  const socket = new WebSocket(rpcUrl);
  try {
    const answer = new Promise((done, fail) => {
      socket.onmessage = ({ data }) => done(JSON.parse(data).result);
      socket.onerror = () => fail(new Error('The node does not answer'));
      socket.onopen = () => socket.send(JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'ledger.getAccountBlockByHash', params: [hash],
      }));
    });
    return await Promise.race([answer, sleep(15_000, null, { ref: false }).then(() => { throw new Error('The node does not answer'); })]);
  } finally { socket.close(); }
}

/** The names of an error and of its causes. Several of them can have the same sentence. */
function codesOf(error) {
  const codes = [];
  for (let cause = error; cause != null; cause = cause.cause) if (typeof cause.code === 'string') codes.push(cause.code);
  return codes.length === 0 ? {} : { codes: [...new Set(codes)] };
}

const chosen = process.argv.slice(2).map(Number), results = [];
let number = 0;
/**
 * Tries one way to pay. `run` can return the transactions, or a reason why this way has to wait,
 * and add facts to the result. `check` sees what the network has. The payments go from the buyer to the seller, unless
 * `routes` names other ways.
 */
async function attempt(way, page, run, check = () => {}, routes = [[buyer, seller]]) {
  number += 1;
  if (chosen.length > 0 && !chosen.includes(number)) return;
  const from = performance.now(), result = { way, page };
  results.push(result);
  print(`${number}. ${way}`);
  openProject(String(number));
  try {
    const outcome = await Promise.race([run(result), sleep(PATIENCE_MS, null, { ref: false }).then(() => {
      throw new Error('It took too long');
    })]);
    if (typeof outcome === 'string') {
      result.skipped = outcome;
      print(`   Skipped. ${outcome}`);
      return;
    }
    result.seconds = Math.round((performance.now() - from) / 100) / 10;
    const paid = outcome ?? readPurchases(inProject('.runtime/payments')).map(({ transaction }) => transaction);
    assert.notEqual(paid.length, 0, 'There is no payment');
    result.transactions = await Promise.all(paid.map(async hash => {
      const { address, toAddress, amount, confirmationDetail, difficulty, fusedPlasma } = await findBlock(hash) ?? {};
      assert(confirmationDetail, `The network does not have ${hash}`);
      assert(routes.some(([from, to]) => from.address === address && to.address === toAddress), `${hash} went from ${address} to ${toAddress}`);
      assert.equal(amount, PRICE);
      return { hash, payer: address, momentum: confirmationDetail.momentumHeight, difficulty, fusedPlasma };
    }));
    check(...result.transactions);
    print(`   ${result.seconds} seconds`);
    for (const { hash } of result.transactions) print(`   ${EXPLORER}${hash}`);
  } catch (error) {
    Object.assign(result, { error: reasonOf(error), ...codesOf(error) });
    result.payments = readPurchases(inProject('.runtime/payments')).map(({ transaction, outcome, reason }) => ({ transaction, outcome, reason }));
    print(`   Failed: ${result.error}`);
    // Something of it may still run. The next way starts its shops anew.
    end();
    express = facilitator = undefined;
  } finally { writeFileSync(join(folder, 'results.json'), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 }); }
}

const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim() || null;
const record = {
  at: new Date().toISOString(), commit, node: process.versions.node, x402: WANTED, network: 'zenon:testnet', chain: chainProfile,
  payer: buyer.address, payTo: seller.address, amount: PRICE, ways: results,
};

const isOpen = port => new Promise(done => {
  const socket = connect(port, '127.0.0.1', () => done(true)).once('error', () => done(false));
  socket.once('close', () => done(false)).once('connect', () => socket.destroy());
});
async function untilOpen(port, program) {
  while (!await isOpen(port)) {
    assert.equal(program.exitCode, null, 'The shop ended early');
    await sleep(200);
  }
}
/** Starts a program that is not for Node. */
function launch(command, args) {
  const child = spawn(command, args, { cwd: project, stdio: 'ignore' });
  ends.push(() => child.kill('SIGKILL'));
  return child;
}
/** Buys the report of a shop with the first program of the page for buyers, or with the second one. */
async function buyReport(origin, index = 0, answer = { report: '...' }) {
  const page = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/', `${origin}/`]]);
  write('buyer.mjs', page[index], SHOW);
  const line = (await start(inProject('buyer.mjs'), [], WALLET).output()).find(text => text.startsWith('200 '));
  assert.deepEqual(JSON.parse(line?.slice(4) ?? 'null'), answer);
}
let facilitator;
const startFacilitator = () => facilitator ??= (async () => {
  const FACILITATOR_PORT = String(await freePort());
  await start('src/facilitator-cli.js', [], { FACILITATOR_PORT }).ready('x402 facilitator listening');
  return FACILITATOR_PORT;
})();

let express;
const startExpress = () => express ??= (async () => {
  const PORT = String(await freePort()), [server, app] = pageOf('OFFICIAL_X402_SERVER.md');
  write('shop.mjs', server, app, LISTEN);
  await start(inProject('shop.mjs'), [], { PORT, ...TLS }).ready('Selling');
  return `https://127.0.0.1:${PORT}`;
})();

try {
  print(`${buyer.address} pays ${showCoins(PRICE, 'ZNN')} each time, and ${seller.address} sells. Both are yours.`);
  const { waiting } = await buyer.status();
  for (const { amount, coin } of waiting) print(`Receiving ${showCoins(amount, coin)}`);
  await buyer.receive(...waiting.map(({ hash }) => hash));
  const { balance: { ZNN, QSR }, fused } = await buyer.status();
  if (ZNN < BigInt(PRICE)) {
    throw new Error('The wallet has no test coins, for example because the testnet was reset. Run "node examples/first-payment.mjs", which waits for new ones');
  }
  print(`The buyer has ${showCoins(ZNN, 'ZNN')} and ${showCoins(QSR, 'QSR')}. ${showCoins(fused, 'QSR')} more are fused.\n`);

  await attempt('A program with createZenonFetch buys from an Express shop', 'OFFICIAL_X402_CLIENT.md', async () => {
    await buyReport(await startExpress());
  });
  await attempt('The official fetch wrapper buys from an Express shop', 'OFFICIAL_X402_CLIENT.md', async () => {
    await buyReport(await startExpress(), 1);
  });
  await attempt('The official axios wrapper buys from a Hono shop and a Fastify shop', 'X402_SUPPORT.md', async () => {
    const PORTS = (await Promise.all([freePort(), freePort()])).join();
    write('shops.mjs', honoAndFastify(seller.address, PRICE));
    write('axios-buyer.mjs', axiosBuyer(PRICE));
    await start(inProject('shops.mjs'), [], { PORTS, ...TLS }).ready('Selling');
    const output = await start(inProject('axios-buyer.mjs'), [], { PORTS, ...WALLET }).output();
    assert.deepEqual(output.filter(line => /^\d/.test(line)), ['200 from Hono', '200 from Fastify']);
  });

  const [tools, agent, proxy] = pageOf('PAID_MCP_TOOLS.md');
  await attempt('An AI agent buys a call of an MCP tool', 'PAID_MCP_TOOLS.md', async () => {
    write('tools.mjs', tools);
    write('agent.mjs', agent);
    assert((await start(inProject('agent.mjs'), [], WALLET).output()).includes('All about Zenon'));
  });
  await attempt('An ordinary MCP client buys one through the proxy', 'PAID_MCP_TOOLS.md', async () => {
    write('tools.mjs', tools);
    write('proxy.mjs', proxy);
    write('ordinary.mjs', mcpClient(['proxy.mjs', process.execPath, '--env-file=network.env', 'tools.mjs'], 'report', { about: 'Zenon' }));
    assert((await start(inProject('ordinary.mjs'), [], { ...network, ...WALLET }).output()).includes('All about Zenon'));
  });
  await attempt('An AI agent with a wallet buys from an Express shop', 'AGENT_WALLET.md', async () => {
    write('agent-wallet.mjs', programsOf('AGENT_WALLET.md', [])[0]);
    write('agent.mjs', mcpClient(['agent-wallet.mjs'], 'fetch_and_pay', { url: `${await startExpress()}/report` }));
    const output = await start(inProject('agent.mjs'), [], { ...network, ...WALLET }).output();
    assert(output.includes('Status 200') && output.includes('{"report":"..."}'), output.join('\n'));
  });
  await attempt('An agent pays another one for a task over A2A', 'PAID_AGENTS.md', async () => {
    const PORT = String(await freePort());
    const [sellerAgent, buyerAgent] = programsOf('PAID_AGENTS.md', [
      ['https://agent.example', `https://127.0.0.1:${PORT}`], ['z1...', seller.address],
    ]);
    write('seller-agent.mjs', sellerAgent, LISTEN);
    write('buyer-agent.mjs', buyerAgent);
    await start(inProject('seller-agent.mjs'), [], { PORT, ...TLS }).ready('Selling');
    assert((await start(inProject('buyer-agent.mjs'), [], WALLET).output()).includes('payment-completed All about Zenon'));
  });

  await attempt('One payment buys credits for three requests', 'CREDITS.md', async () => {
    const PORT = String(await freePort()), origin = `https://127.0.0.1:${PORT}`;
    await start('examples/credits-server.mjs', [], {
      PORT, ...TLS, ZENON_PAY_TO: seller.address, ZENON_AMOUNT: PRICE, CREDIT_REQUESTS: '3',
    }).ready('Selling ');
    for (const about of ['one', 'two', 'three']) {
      const ask = start('examples/credits-client.mjs', [`${origin}/credits`, `${origin}/report?about=${about}`, PRICE], WALLET);
      assert.match((await ask.output()).at(-1), new RegExp(`^200 {"about":"${about}",`));
    }
  });
  await attempt('A Python program buys through the paying proxy', 'OFFICIAL_X402_CLIENT.md', async () => {
    if (spawnSync('python3', ['--version']).status !== 0) return 'There is no python3';
    const PAYING_PROXY_PORT = String(await freePort());
    await start('examples/paying-proxy.mjs', [PRICE, PRICE], { ...WALLET, PAYING_PROXY_PORT }).ready('Paying at ');
    const [program] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/', `${await startExpress()}/`]], 'python');
    const child = spawn('python3', ['-c', program], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] });
    ends.push(() => child.kill('SIGKILL'));
    assert.deepEqual(JSON.parse(Buffer.concat(await child.stdout.toArray()).toString()), { report: '...' });
  });

  const python = (certificate, key, ...command) => async () => {
    if (!existsSync(PYTHON)) return 'The official Python package is not installed';
    const [scheme, flask, fastapi] = programsOf('PYTHON_X402_SERVER.md', [
      ['127.0.0.1:8403', `127.0.0.1:${await startFacilitator()}`], ['z1...', seller.address],
    ], 'python');
    const port = await freePort();
    write('zenon_x402.py', scheme);
    write('shop.py', command.includes('flask') ? flask : fastapi);
    const options = ['--port', String(port), certificate, TLS.TLS_CERT_FILE, key, TLS.TLS_KEY_FILE];
    await untilOpen(port, launch(PYTHON, ['-m', ...command, ...options]));
    await buyReport(`https://127.0.0.1:${port}`);
  };
  await attempt('A Flask shop sells', 'PYTHON_X402_SERVER.md', python('--cert', '--key', 'flask', '--app', 'shop', 'run'));
  await attempt('A FastAPI shop sells', 'PYTHON_X402_SERVER.md', python('--ssl-certfile', '--ssl-keyfile', 'uvicorn', 'shop:app'));
  await attempt('A Go shop sells', 'GO_X402_SERVER.md', async () => {
    const env = { ...process.env, GOPROXY: 'off', GOTOOLCHAIN: 'local', GOFLAGS: '-mod=readonly' };
    if (spawnSync('go', ['mod', 'download'], { cwd: GO, env }).status !== 0) return 'The official Go package is not downloaded';
    const port = await freePort();
    const programs = programsOf('GO_X402_SERVER.md', [
      ['127.0.0.1:8403', `127.0.0.1:${await startFacilitator()}`], ['127.0.0.1:8402', `127.0.0.1:${port}`],
      ['z1...', seller.address],
    ], 'go');
    for (const [index, name] of ['zenon.go', 'main.go', 'proxy.go'].entries()) write(name, programs[index]);
    for (const name of ['go.mod', 'go.sum']) copyFileSync(join(GO, name), inProject(name));
    copyFileSync(TLS.TLS_CERT_FILE, inProject('tls-cert.pem'));
    copyFileSync(TLS.TLS_KEY_FILE, inProject('tls-key.pem'));
    execFileSync('go', ['build', '-o', 'shop', '.'], { cwd: project, env, stdio: 'ignore' });
    await untilOpen(port, launch('./shop', []));
    await buyReport(`https://127.0.0.1:${port}`);
  });

  await attempt('One payment buys 100 requests from a prepaid provider', 'PREPAID_PROVIDER.md', async result => {
    if (process.platform === 'win32' || !['24', '26'].includes(process.versions.node.split('.')[0])) return 'The provider needs Node.js 24 or 26 on Linux or macOS';
    const [shop, purchase, settings] = ['my-shop', 'my-purchase', 'settings.json'].map(inProject), port = await freePort();
    const buy = (...args) => start('src/prepaid-buyer-cli.js', args, WALLET).output();
    writeFileSync(settings, JSON.stringify({
      name: 'my-shop', origin: `https://127.0.0.1:${port}`, payTo: seller.address, amount: PRICE, requests: 100, hours: 1,
      buyer: JSON.parse((await buy('create', purchase)).join('\n')),
    }));
    await start('src/issued-provider-setup-cli.js', [settings, shop]).output();
    copyFileSync(TLS.TLS_CERT_FILE, join(shop, 'tls-cert.pem'));
    copyFileSync(TLS.TLS_KEY_FILE, join(shop, 'tls-key.pem'));
    const provider = start('src/issued-provider-run-cli.js', [shop]);
    await provider.ready('Waiting for the payment');
    await buy('buy', purchase, join(shop, 'offer.json'), PRICE);
    await buy('use', purchase, '60');

    // Another process serves the rest of the grant. It also repeats every result for nothing.
    await provider.kill();
    const successor = start('src/issued-provider-run-cli.js', [shop]);
    await successor.ready('Serving ');
    await buy('use', purchase, '40');
    const path = join(purchase, 'results.jsonl'), results = readFileSync(path, 'utf8');
    writeFileSync(path, '');
    await buy('use', purchase, '100');
    assert.equal(readFileSync(path, 'utf8'), results);
    await successor.stop();
    const { readLedger } = await import('../test-support/issued-provider-native-fixture.mjs');
    const { grants } = readLedger(JSON.parse(readFileSync(join(shop, 'provider.json'), 'utf8'))).ledger.state;
    result.facts = {
      grants: grants.map(({ consumedUnits, heldUnits }) => ({ consumedUnits, heldUnits })),
      differentResults: new Set(results.trim().split('\n').map(line => JSON.stringify(JSON.parse(line).result))).size,
      restartedAfter: 60, repeated: 100,
    };
    assert.deepEqual([result.facts.grants, result.facts.differentResults], [[{ consumedUnits: 100, heldUnits: 0 }], 100]);
    return [JSON.parse(readFileSync(join(purchase, 'payment.json'), 'utf8')).payload.transaction.hash];
  });

  await attempt('A wallet with fused QSR pays without a proof of work', 'PUBLIC_TESTNET_PAYMENT.md', async () => {
    if (fused < ENOUGH_QSR) {
      if (QSR < ENOUGH_QSR) return 'The wallet has too few QSR. The faucet gives some';
      print(`   Fusing ${showCoins(ENOUGH_QSR, 'QSR')}`);
      await buyer.fuse(ENOUGH_QSR);
    }
    await buyReport(await startExpress());
  }, ({ difficulty }) => assert.equal(difficulty, 0, 'The payment had a proof of work'));
  await attempt('The seller receives what it has earned', 'PUBLIC_TESTNET_PAYMENT.md', async () => {
    const { waiting: transfers, balance: { ZNN: before } } = await seller.status(), hashes = transfers.map(({ hash }) => hash);
    if (hashes.length === 0) return 'Nothing waits for the seller';
    await seller.receive(...hashes);
    assert.equal((await seller.status()).balance.ZNN, transfers.reduce((sum, { amount }) => sum + amount, before));
    return hashes;
  });

  await attempt('One payment buys two calls of an MCP tool from a server', 'PAID_MCP_TOOLS.md', async () => {
    const port = await freePort(), front = await startLocalHttps({ cert: readFileSync(TLS.TLS_CERT_FILE), key: readFileSync(TLS.TLS_KEY_FILE) }, port);
    ends.push(() => front.close());
    const address = `https://127.0.0.1:${front.address().port}`;
    const page = pageOf('PAID_MCP_TOOLS.md', ["'https://shop.example'", `'${address}'`], ['3000', String(port)]);
    write('credit-shop.mjs', page.find(text => text.includes(', CALLS = 100;')));
    write('credit-proxy.mjs', page.find(text => text.includes("name: 'credit-proxy'")));
    await start(inProject('credit-shop.mjs'), [], {}).ready('Selling');
    for (const about of ['Zenon', 'momentums']) {
      write('ordinary.mjs', mcpClient(['credit-proxy.mjs', address], 'report', { about }));
      assert((await start(inProject('ordinary.mjs'), [], { ...network, ...WALLET }).output()).includes(`All about ${about}`));
    }
    assert.equal(readPurchases(inProject('.runtime/payments')).length, 1);
  });
  await attempt('A shop sends a reply part by part', 'OFFICIAL_X402_SERVER.md', async () => {
    const PORT = String(await freePort()), page = pageOf('OFFICIAL_X402_SERVER.md');
    write('shop.mjs', page[0], page[1], page.find(text => text.includes("'GET /story'")), LISTEN);
    await start(inProject('shop.mjs'), [], { PORT, ...TLS }).ready('Selling');
    const [program] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', `https://127.0.0.1:${PORT}/story`]]);
    write('buyer.mjs', program, SHOW_PARTS);
    assert.equal((await start(inProject('buyer.mjs'), [], WALLET).output()).at(-1), '200 Once upon a time true');
  });
  await attempt('Two accounts of one wallet pay at the same time', 'OFFICIAL_X402_CLIENT.md', async () => {
    // The seller has the second account, so the third and the fourth pay. Each gets the coins for that.
    const poor = [];
    for (const helper of helpers) {
      const { balance, waiting: transfers } = await helper.status();
      if (balance.ZNN + transfers.reduce((sum, { amount, coin }) => sum + (coin === 'ZNN' ? amount : 0n), 0n) < BigInt(PRICE)) poor.push(helper.address);
    }
    if (poor.length > 0) print(`   Sending ${showCoins(PRICE, 'ZNN')} to ${poor.length} more accounts of the wallet`);
    await buyer.send(BigInt(PRICE), ...poor);
    for (const helper of helpers) await helper.receive(...(await helper.status()).waiting.map(({ hash }) => hash));
    const [program] = programsOf('OFFICIAL_X402_CLIENT.md', []), url = `${await startExpress()}/report`;
    write('buyer.mjs', program.split('const reply = ')[0], `
      const replies = await Promise.all(['?for=one', '?for=two'].map(query => fetchWithPayment('${url}' + query)));
      console.log(replies.map(({ status }) => status).join());`);
    const output = await start(inProject('buyer.mjs'), [], { ...WALLET, ZENON_ACCOUNT_INDEX: '2', ZENON_ACCOUNTS: '2' }).output();
    assert.equal(output.at(-1), '200,200');
  }, (...payments) => {
    assert.equal(new Set(payments.map(({ payer }) => payer)).size, 2, 'One account has paid for both');
  }, helpers.map(helper => [helper, seller]));
  await attempt('The seller gives a payment back', 'OFFICIAL_X402_SERVER.md', async () => {
    await buyReport(await startExpress());
    const [{ transaction }] = readPurchases(inProject('.runtime/payments'));
    await findBlock(transaction);
    await seller.receive(...(await seller.status()).waiting.map(({ hash }) => hash));
    const refund = async () => (await start('examples/wallet.mjs', ['refund', transaction], { ...network, ZENON_MNEMONIC: mnemonic, ZENON_ACCOUNT_INDEX: '1' }).output()).filter(line => line !== '');
    // The list of sales is in the folder of the first shop, so a third line says that there is none here.
    const [sending, link] = await refund(), [notice, same] = await refund();
    assert.match(sending, /^Sending 0\.001 ZNN back to /);
    assert.deepEqual([notice, same], ['This payment went back already. Nothing was sent', link]);
    return [transaction, link.slice(EXPLORER.length)];
  }, undefined, [[buyer, seller], [seller, buyer]]);
  const python3 = ['python3', 'python'].find(name => spawnSync(name, ['--version']).status === 0);
  /** Sells the service of the page, which knows nothing about payments, and returns the address of the shop. */
  const startService = async (...sold) => {
    const port = await freePort(), PORT = String(await freePort()), [service] = programsOf('SELL_A_SERVICE.md', [['5001', String(port)]], 'python');
    write('service.py', service);
    await untilOpen(port, launch(python3, ['service.py']));
    await start('examples/selling-proxy.mjs', [`http://127.0.0.1:${port}`, ...sold], { PORT, ...TLS, ZENON_PAY_TO: seller.address }).ready('Selling ');
    return `https://127.0.0.1:${PORT}/`;
  };
  await attempt('A service that knows nothing about payments sells through a proxy', 'SELL_A_SERVICE.md', async () => {
    if (python3 === undefined) return 'Python is not installed';
    write('buyer.mjs', programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/', await startService('GET /report=0.001 The report of today')]])[0], SHOW);
    // The service has seen who has paid.
    assert.equal((await start(inProject('buyer.mjs'), [], WALLET).output()).find(line => line.startsWith('200 ')), `200 The report for ${buyer.address}`);
  });
  await attempt('A Python program gets three reports of such a service for one payment', 'SELL_A_SERVICE.md', async () => {
    if (python3 === undefined) return 'Python is not installed';
    const [program] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/', await startService('3 requests=0.001', 'GET /report=credit')]], 'python');
    await start('examples/paying-proxy.mjs', [PRICE, PRICE], { ...WALLET, PAYING_PROXY_PORT: String(await freePort()) }).ready('Paying at ');
    for (let left = 3; left > 0; left -= 1) {
      const child = spawn(python3, ['-c', program], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] });
      ends.push(() => child.kill('SIGKILL'));
      assert.equal(Buffer.concat(await child.stdout.toArray()).toString().trim(), `The report for ${buyer.address}`);
    }
    assert.equal(readPurchases(inProject('.runtime/payments')).length, 1);
  });
  await attempt('One payment buys two calls of a tool whose server knows nothing about payments', 'PAID_MCP_TOOLS.md', async () => {
    const port = await freePort(), front = await startLocalHttps({ cert: readFileSync(TLS.TLS_CERT_FILE), key: readFileSync(TLS.TLS_KEY_FILE) }, port);
    ends.push(() => front.close());
    const address = `https://127.0.0.1:${front.address().port}`;
    const page = pageOf('PAID_MCP_TOOLS.md', ["'https://shop.example'", `'${address}'`], ['3000', String(port)], ['amount: 5_000_000', `amount: ${PRICE}`]);
    write('server.mjs', TOOL_SERVER);
    write('tool-shop.mjs', page.find(text => text.includes('const PRICES = ')));
    write('credit-proxy.mjs', page.find(text => text.includes("name: 'credit-proxy'")));
    // The shop starts this server by itself.
    await start(inProject('tool-shop.mjs'), [process.execPath, 'server.mjs'], {}).ready('Selling');
    for (const about of ['Zenon', 'momentums']) {
      write('ordinary.mjs', mcpClient(['credit-proxy.mjs', address], 'report', { about }));
      assert((await start(inProject('ordinary.mjs'), [], { ...network, ...WALLET }).output()).includes(`All about ${about}`));
    }
    assert.equal(readPurchases(inProject('.runtime/payments')).length, 1);
  });
} catch (error) {
  record.stopped = { at: new Date().toISOString(), error: reasonOf(error), ...codesOf(error) };
  print(`Stopped: ${record.stopped.error}`);
  process.exitCode = 1;
} finally { end(); }

const tried = results.filter(({ skipped }) => skipped === undefined), failed = tried.filter(({ error }) => error !== undefined);
if (failed.length > 0) process.exitCode = 1;
writeFileSync(join(folder, 'results.json'), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
print(`\n${tried.length - failed.length} of ${tried.length} ways worked. The record is in ${join(folder, 'results.json')}`);
