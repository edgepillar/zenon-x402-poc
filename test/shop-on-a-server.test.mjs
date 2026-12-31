// Runs the shops of docs/SHOP_ON_A_SERVER.md as they stand there. The first test only needs the official
// packages. The others install this repository from GitHub, start containers and add a service to the
// system. They only exist if SHOP_PACKAGE says what npm has to install, as the job "Shops on a server" does.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { buyReport } from '../test-support/buy-report.mjs';
import { ROOT, createLab, createProject, mnemonic, programsOf } from '../test-support/command-lab.mjs';
import { startTlsProxy } from '../test-support/tls-proxy.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const PAGE = 'SHOP_ON_A_SERVER.md', PRICE = '100000', { SHOP_PACKAGE } = process.env;
const PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules');
const SOLD = /0\.001 ZNN from 1 payment of 1 buyer$/m, SALES = 'node_modules/zenon-x402-poc/examples/sales.mjs';
const testOnServer = SHOP_PACKAGE === undefined ? () => {} : (name, work, timeout = 240_000) => test(name, { timeout }, work);

const parts = (language, ...values) => programsOf(PAGE, values, language);
const [program] = parts('js', ['z1...', PAYEE]);
const envFile = settings => Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join('');

test('the page and the other tests use the same versions of the official packages', () => {
  const read = (...path) => readFileSync(join(ROOT, ...path), 'utf8'), page = read('docs', PAGE);
  const { dependencies } = JSON.parse(read('test-support', 'official-packages', 'package.json'));
  const shown = [...page.matchAll(/(@x402\/\w+)@([\d.]+)/g)];
  assert.equal(shown.length, 2);
  for (const [, name, version] of shown) assert.equal(version, dependencies[name], name);
  const [, python] = /\nx402==(\S+)/.exec(read('test-support', 'official-python', 'requirements.txt'));
  assert(page.includes(`"x402[httpx]==${python}"`));
});

test('the shop of the page keeps its replies and stops when it is told to', {
  timeout: 120_000, skip: existsSync(PACKAGES) ? false : 'The official packages are not installed',
}, async t => {
  const lab = await createLab(t), PORT = String(await freePort());
  lab.node.setBalance(10n * BigInt(PRICE));
  const project = createProject(lab.directory, readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name)));
  const file = join(project, 'shop.mjs');
  // The service has made this folder before.
  mkdirSync(join(project, '.runtime'), { mode: 0o700 });
  writeFileSync(file, program);
  const open = async () => {
    const shop = lab.start(file, [], { PORT }, project);
    await shop.ready('Selling');
    return shop;
  };
  const shop = await open(), origin = await startTlsProxy(t, lab.tls, Number(PORT));
  const buy = () => buyReport(lab, `${origin}/report`, PRICE, { keepsReplies: true });
  const repeat = await buy();
  await repeat();

  // Somebody has paid and waits for the momentum when the shop has to stop. It ends after this reply.
  lab.node.hold(true);
  const sold = buy();
  await lab.waitUntil(() => lab.node.published.length === 2);
  const stopped = shop.stop();
  // On a busy computer, a request can still arrive before the shop has noticed that.
  await lab.waitUntil(() => new Promise(resolve => {
    const socket = connect(Number(PORT), '127.0.0.1').once('error', () => resolve(true)).once('connect', () => {
      socket.destroy();
      resolve(false);
    });
  }));
  await assert.rejects(repeat());
  lab.node.hold(false);
  const repeatSecond = await sold;
  await stopped;
  const next = await open();
  await repeat();
  await repeatSecond();

  // The shop crashes while the program of the page for buyers waits. That gets the report from the new one.
  const [buyer] = programsOf('OFFICIAL_X402_CLIENT.md', [['https://seller.example/report', `${origin}/report`]]);
  writeFileSync(join(project, 'buyer.mjs'), `${buyer}\nconsole.log(reply.status, await reply.text());`);
  lab.node.hold(true);
  const purchase = lab.start(join(project, 'buyer.mjs'), [], {
    ...lab.settings, ZENON_MNEMONIC: mnemonic, NODE_EXTRA_CA_CERTS: lab.certPath,
  }, project).output();
  await lab.waitUntil(() => lab.node.published.length === 3);
  await next.kill();
  lab.node.hold(false);
  await sleep(1_000);
  await open();
  assert.equal((await purchase).at(-1), '200 {"report":"..."}');
  assert.equal(lab.node.published.length, 3);
});

/** Runs a command and returns what it prints. If it fails, the error has all of it. */
async function run(command, args, options) {
  try { return (await promisify(execFile)(command, args, { maxBuffer: 1 << 26, ...options })).stdout; } catch (error) {
    throw new Error([`${command} ${args.join(' ')}`, error.stdout, error.stderr].join('\n'));
  }
}

/** The folder that the first commands of the page make. The shop then gets the node of the test. */
async function makeFolder(lab, name) {
  const folder = join(lab.directory, name), [commands] = parts('sh', ['github:edgepillar/zenon-x402-poc', SHOP_PACKAGE]);
  mkdirSync(folder);
  await run('sh', ['-ec', commands], { cwd: folder });
  writeFileSync(join(folder, 'shop.mjs'), program);
  writeFileSync(join(folder, '.env'), envFile(lab.settings));
  return folder;
}

const portOf = ({ settings }) => Number(new URL(settings.ZENON_RPC_URL).port);

/** The node and the shops of a test only listen to this computer. This is a way to such a port for containers. */
async function openPort(t, inside) {
  const way = createServer(socket => {
    const target = connect(inside, '127.0.0.1');
    for (const [from, to] of [[socket, target], [target, socket]]) from.on('error', () => to.destroy()).pipe(to);
  });
  await new Promise(resolve => { way.listen(0, '0.0.0.0', resolve); });
  t.after(() => way.close());
  return `${inside}:${way.address().port}`;
}

/** Does `work`, then `end`. If the work fails, `show` prints what helps to understand it. */
async function until(end, show, work) {
  try { return await work(); } catch (error) {
    console.error(await show().catch(problem => problem.message));
    throw error;
  } finally { await end(); }
}

/** Caddy signs the certificate for `localhost` itself. Returns a lab whose buyers trust it. */
async function trustCaddy(lab, exec) {
  let cert;
  await lab.waitUntil(async () => {
    cert = await exec('cat', '/data/caddy/pki/authorities/local/root.crt').catch(() => undefined);
    return cert !== undefined;
  });
  return { ...lab, tls: { cert } };
}

/** What a container needs for the ports of `FORWARD`. */
const wayOut = FORWARD => ({
  extra_hosts: ['host.docker.internal:host-gateway'],
  environment: { NODE_OPTIONS: '--import /forward.mjs', FORWARD },
  volumes: [`${join(ROOT, 'test-support', 'forward.mjs')}:/forward.mjs:ro`],
});

/**
 * Sells with the containers of the page. `usesNode` is the one with the facilitator, and `change` can
 * take other services. Another program can use the ports 80 and 443 of this computer.
 */
async function withContainers(t, lab, folder, usesNode, sell, change = compose => compose) {
  const [http, https] = [await freePort(), await freePort()];
  const [compose, services] = parts('yaml', ['shop.example', 'localhost'], ['"80:80"', `"${http}:80"`], ['"443:443"', `"${https}:443"`]);
  writeFileSync(join(folder, 'compose.yaml'), change(compose, services));
  writeFileSync(join(folder, 'compose.override.yaml'), JSON.stringify({ services: { [usesNode]: wayOut(await openPort(t, portOf(lab))) } }));
  const docker = (...args) => run('docker', ['compose', ...args], { cwd: folder });
  // The folder has to exist until the containers have gone.
  await until(() => docker('down', '--volumes', '--timeout', '1'), () => docker('logs'), async () => {
    await docker('up', '--detach', '--build');
    const buyer = await trustCaddy(lab, (...args) => docker('exec', 'caddy', ...args));
    await sell(docker, options => buyReport(buyer, `https://localhost:${https}/report`, PRICE, options));
  });
}

testOnServer('the shop of the page runs in containers', async t => {
  const lab = await createLab(t), folder = await makeFolder(lab, 'shop');
  lab.node.setBalance(10n * BigInt(PRICE));
  writeFileSync(join(folder, 'Dockerfile'), parts('dockerfile')[0]);
  await withContainers(t, lab, folder, 'shop', async (docker, buy) => {
    const repeat = await buy({ keepsReplies: true });
    await repeat();
    assert.equal((await docker('exec', 'shop', 'id', '-un')).trim(), 'node');

    // It stops at once if nobody waits, and a new container still knows its payments.
    const from = performance.now();
    await docker('stop', 'shop');
    assert(performance.now() - from < 8_000);
    await docker('up', '--detach', '--force-recreate', 'shop');
    assert.match(await docker('exec', 'shop', 'node', SALES), SOLD);
    const [{ hash }] = lab.node.published, [, , , ...refund] = parts('sh', ['0283ee71...', hash]).find(text => text.startsWith('docker compose exec shop') && text.includes(' refund ')).trim().split(' ');
    await lab.waitUntil(() => repeat().then(() => true, () => false));
    // The command for a refund has no wallet here. It closes the payment before somebody sends the money.
    await assert.rejects(docker('exec', 'shop', ...refund.slice(1)), /Stopped: This payment did not go back yet, and there is no wallet here\. Nobody can use it any more\./);
    await assert.rejects(repeat());
    assert.match(await docker('exec', 'shop', 'node', SALES, 'undelivered'), /Nobody can use this payment any more, but no refund is noted/);
  });
});

/** The page puts these two in the place of the shop. */
const withFacilitator = (compose, services) => compose.replace(/^services:\n {2}shop:\n[\s\S]*?(?=^ {2}caddy:)/m, services);

/** The shop of the folder has changed and keeps its replies now, with the last services of the page. A new container has them too. */
async function sellWithReplies(lab, folder, docker, buy) {
  writeFileSync(join(folder, 'replies.yaml'), parts('yaml')[2]);
  const compose = (...args) => docker('--file', 'compose.yaml', '--file', 'compose.override.yaml', '--file', 'replies.yaml', ...args);
  await compose('up', '--detach', '--build');
  let repeat;
  // Nobody can pay before the facilitator is there.
  await lab.waitUntil(async () => (repeat = await buy({ keepsReplies: true }).catch(() => undefined)) !== undefined);
  await repeat();
  await compose('up', '--detach', '--force-recreate', 'shop');
  await lab.waitUntil(() => repeat().then(() => true, () => false));
}

testOnServer('the Python shop of the page runs in containers', async t => {
  const lab = await createLab(t), folder = await makeFolder(lab, 'python');
  lab.node.setBalance(10n * BigInt(PRICE));
  const [forNode, forPython] = parts('dockerfile'), line = 'COPY shop.mjs ./\n';
  assert(forNode.includes(line));
  writeFileSync(join(folder, 'Dockerfile'), forNode.replace(line, ''));
  writeFileSync(join(folder, 'shop.Dockerfile'), forPython);
  const [scheme, , shop] = programsOf('PYTHON_X402_SERVER.md', [['http://127.0.0.1:8403', 'http://facilitator:8403'], ['z1...', PAYEE]], 'python');
  assert.match(shop, /FastAPI/);
  writeFileSync(join(folder, 'zenon_x402.py'), scheme);
  writeFileSync(join(folder, 'shop.py'), shop);
  await withContainers(t, lab, folder, 'facilitator', async (docker, buy) => {
    await buy();
    assert.match(await docker('exec', 'facilitator', 'node', SALES), SOLD);

    const [replies, route] = ['class PaidReplies', 'replies = PaidReplies('].map(text => programsOf('PYTHON_X402_SERVER.md', [], 'python').find(program => program.includes(text)));
    const [, given] = /`(PaidReplies\("replies\/[^`]+\))`/.exec(readFileSync(join(ROOT, 'docs', PAGE), 'utf8'));
    // The page for Python says what is different with FastAPI. Each work of the shop makes something else.
    const forFastApi = route.replace('from flask import request', 'from fastapi import Request').replace('def report():', 'def report(request: Request):')
      .replace(/PaidReplies\("[^"]+"\)/, given).replace('{"report": "..."}', '{"report": "...", "id": __import__("uuid").uuid4().hex}');
    writeFileSync(join(folder, 'replies.py'), replies);
    writeFileSync(join(folder, 'shop.py'), shop.split('@app.get("/report")')[0] + forFastApi);
    await sellWithReplies(lab, folder, docker, buy);
  }, withFacilitator);
}, 480_000);

testOnServer('the shop in Go of the page runs in containers', async t => {
  const lab = await createLab(t), folder = await makeFolder(lab, 'go');
  lab.node.setBalance(10n * BigInt(PRICE));
  const [forNode, , forGo] = parts('dockerfile'), page = readFileSync(join(ROOT, 'docs', PAGE), 'utf8');
  writeFileSync(join(folder, 'Dockerfile'), forNode.replace('COPY shop.mjs ./\n', ''));
  writeFileSync(join(folder, 'shop.Dockerfile'), forGo);
  // What the page changes in the shop.
  const [, facilitator, address] = /change the address of the facilitator to\s+`(\S+)` and the one in the last line to `(\S+)`\./.exec(page);
  const [scheme, main, proxy, lastLine] = programsOf('GO_X402_SERVER.md', [['http://127.0.0.1:8403', facilitator], ['z1...', PAYEE]], 'go');
  const shop = main.replace(/\tlog\.Fatal\(.*\n/, lastLine.replace('127.0.0.1:8402', address));
  for (const [name, program] of Object.entries({ 'zenon.go': scheme, 'proxy.go': proxy, 'main.go': shop })) writeFileSync(join(folder, name), program);
  for (const name of ['go.mod', 'go.sum']) copyFileSync(join(ROOT, 'test-support', 'official-go', name), join(folder, name));
  await withContainers(t, lab, folder, 'facilitator', async (docker, buy) => {
    await buy();
    assert.match(await docker('exec', 'facilitator', 'node', SALES), SOLD);

    const [replies, route] = ['func KeepReplies(', 'KeepReplies("replies"'].map(text => programsOf('GO_X402_SERVER.md', [], 'go').find(program => program.includes(text)));
    const handler = /\tshop\.HandleFunc\([\s\S]*?\n\t\}\)\n/;
    assert.match(shop, handler);
    writeFileSync(join(folder, 'replies.go'), replies);
    // Each work of the shop makes something else.
    writeFileSync(join(folder, 'main.go'), shop.replace(handler, route.replace('"..."}`', '"...","id":"` + rand.Text() + `"}`')).replace('import (\n', 'import (\n\t"crypto/rand"\n'));
    await sellWithReplies(lab, folder, docker, buy);
  }, withFacilitator);
}, 600_000);

/** The service in Python of the page for people who have one already, with the report that a buyer of these tests expects. `host` is where it listens. */
const serviceOf = (host, port = '5001') => programsOf('SELL_A_SERVICE.md', [['("127.0.0.1", 5001)', `("${host}", ${port})`]], 'python')[0]
  .replace(/self\.wfile\.write\(.*\)/, `self.wfile.write(('{"report": "...", "id": "' + __import__("uuid").uuid4().hex + '", "payer": "' + self.headers["X-Paid-By"] + '"}').encode())`);
/** What `examples/settings.mjs .env z1...` adds to the settings. */
const SELLER = { ZENON_PAY_TO: PAYEE, TLS_CERT_FILE: 'tls-cert.pem', TLS_KEY_FILE: 'tls-key.pem' };

testOnServer('a service that knows nothing about payments sells in containers', async t => {
  const lab = await createLab(t), folder = await makeFolder(lab, 'existing');
  lab.node.setBalance(10n * BigInt(PRICE));
  writeFileSync(join(folder, 'Dockerfile'), parts('dockerfile')[0].replace('COPY shop.mjs ./\n', ''));
  writeFileSync(join(folder, '.env'), envFile({ ...lab.settings, ...SELLER }));
  writeFileSync(join(folder, 'service.py'), serviceOf('0.0.0.0'));
  await withContainers(t, lab, folder, 'shop', async (docker, buy) => {
    const repeat = await buy({ keepsReplies: true });
    await repeat();
    assert.match(await docker('exec', 'shop', 'node', SALES), SOLD);
    // Nobody pays while the service is away. After that, the same payment still gets the same report.
    await docker('stop', '--timeout', '1', 'service');
    await assert.rejects(repeat());
    await docker('start', 'service');
    await lab.waitUntil(() => repeat().then(() => true, () => false));
  }, compose => {
    const [, https] = /"(\d+):443"/.exec(compose), [services] = programsOf('SELL_A_SERVICE.md', [['https://shop.example', `https://localhost:${https}`]], 'yaml');
    return withFacilitator(compose, services);
  });
});

testOnServer('the shop of the page runs as a service', async t => {
  const lab = await createLab(t), folder = await makeFolder(lab, 'service'), sudo = (...args) => run('sudo', args);
  lab.node.setBalance(10n * BigInt(PRICE));
  await sudo('ln', '-sf', process.execPath, '/usr/bin/node');
  await sudo('cp', '-R', folder, '/srv/shop');
  await sudo('chown', '-R', 'root', '/srv/shop');
  const commands = parts('sh'), command = start => commands.find(text => text.includes(start));
  await run('sh', ['-ec', command('sudo useradd')]);
  writeFileSync(join(lab.directory, 'shop.service'), parts('ini')[0]);
  await sudo('cp', join(lab.directory, 'shop.service'), '/etc/systemd/system/shop.service');
  const caddyfile = join(lab.directory, 'Caddyfile'), caddy = 'caddy-of-the-service', name = `localhost:${await freePort()}`;
  // Without the first line, Caddy also needs the port 80.
  writeFileSync(caddyfile, `{\n\tauto_https disable_redirects\n}\n${parts('text', ['shop.example', name])[0]}`);
  const end = () => Promise.all([sudo('systemctl', 'disable', '--now', 'shop'), run('docker', ['rm', '--force', caddy])]);
  await until(end, () => sudo('journalctl', '--unit', 'shop', '--no-pager'), async () => {
    await run('sh', ['-ec', command('systemctl enable').split('\n')[0]]);
    await run('docker', ['run', '--detach', '--name', caddy, '--network', 'host', '--volume', `${caddyfile}:/etc/caddy/Caddyfile:ro`, 'caddy:2']);
    const buyer = await trustCaddy(lab, (...args) => run('docker', ['exec', caddy, ...args]));
    const repeat = await buyReport(buyer, `https://${name}/report`, PRICE, { keepsReplies: true });
    await repeat();
    assert.match(await run('sh', ['-ec', command('sudo -u shop node node_modules/zenon-x402-poc/examples/sales.mjs')]), SOLD);

    // It comes back after a crash.
    await sudo('systemctl', 'kill', '--signal', 'KILL', 'shop');
    await assert.rejects(repeat());
    await lab.waitUntil(() => repeat().then(() => true, () => false));

    // There is no wallet on this server. The user of the shop can close a payment before it goes back, with the settings of the shop.
    const [{ hash }] = lab.node.published, refund = command('cd /srv/shop && sudo -u shop node node_modules/zenon-x402-poc/examples/wallet.mjs refund').replace('0283ee71...', hash);
    await assert.rejects(run('sh', ['-ec', refund]), /Stopped: This payment did not go back yet, and there is no wallet here\. Nobody can use it any more\./);
    await assert.rejects(repeat());

    // Another page sells a service that exists already. It changes two lines, and the settings have an address for the money.
    const port = String(await freePort()), [lines] = programsOf('SELL_A_SERVICE.md', [['https://shop.example', `https://${name}`], ['127.0.0.1:5001', `127.0.0.1:${port}`]], 'ini');
    writeFileSync(join(lab.directory, 'service.py'), serviceOf('127.0.0.1', port));
    const service = spawn('python3', [join(lab.directory, 'service.py')], { stdio: 'ignore' });
    t.after(() => service.kill());
    writeFileSync(join(lab.directory, 'shop.service'), parts('ini')[0].replace(/^ExecStart=.*\n/m, () => lines));
    writeFileSync(join(lab.directory, 'more.env'), envFile(SELLER));
    await sudo('cp', join(lab.directory, 'shop.service'), '/etc/systemd/system/shop.service');
    await sudo('sh', '-c', `cat ${join(lab.directory, 'more.env')} >> /srv/shop/.env`);
    await sudo('systemctl', 'daemon-reload');
    await sudo('systemctl', 'restart', 'shop');
    const again = await buyReport(buyer, `https://${name}/report`, PRICE, { keepsReplies: true });
    await again();
  });
});

testOnServer('an agent in a container pays through the proxy in another one', async t => {
  const lab = await createLab(t), folder = await makeFolder(lab, 'agent'), PORT = await freePort(), page = 'OFFICIAL_X402_CLIENT.md';
  const shop = `https://127.0.0.1:${PORT}/paid`;
  await lab.start('examples/official-server.mjs', [], { PORT: String(PORT), ...lab.server }).ready('Selling ');
  writeFileSync(join(folder, 'network.env'), envFile(lab.settings));
  writeFileSync(join(folder, 'wallet.env'), `ZENON_MNEMONIC="${mnemonic}"\n`);
  writeFileSync(join(folder, 'wallet.Dockerfile'), programsOf(page, [], 'dockerfile')[0]);
  writeFileSync(join(folder, 'compose.yaml'), programsOf(page, [], 'yaml')[0]);
  // The agent is the program of the page. It starts once.
  writeFileSync(join(folder, 'agent.py'), programsOf(page, [['.runtime/', '/payments/'], ['https://seller.example/report', shop]], 'python')[0]);
  writeFileSync(join(folder, 'Dockerfile'), 'FROM python:3.13-slim\nCOPY agent.py /\nCMD ["python", "/agent.py"]\n');
  // The user of the container can read it.
  writeFileSync(join(folder, 'shop-cert.pem'), lab.tls.cert);
  const { volumes, environment, ...way } = wayOut(`${await openPort(t, portOf(lab))},${await openPort(t, PORT)}`);
  writeFileSync(join(folder, 'compose.override.yaml'), JSON.stringify({ services: { wallet: {
    ...way, environment: { ...environment, NODE_EXTRA_CA_CERTS: '/tls-cert.pem' }, volumes: [...volumes, './shop-cert.pem:/tls-cert.pem:ro'],
  } } }));
  const docker = (...args) => run('docker', ['compose', ...args], { cwd: folder });
  await until(() => docker('down', '--volumes', '--timeout', '1'), () => docker('logs'), async () => {
    await docker('build');
    await docker('up', '--detach', 'wallet');
    await lab.waitUntil(async () => (await docker('logs', 'wallet')).includes('Paying at http://wallet:8405/'));
    assert.equal(JSON.parse(await docker('run', '--rm', 'agent')).message, 'Paid with Zenon');
    assert.equal(lab.node.published.length, 1);
  });
});
