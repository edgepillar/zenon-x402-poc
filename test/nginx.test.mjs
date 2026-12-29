// Puts the site for nginx from docs/OFFICIAL_X402_SERVER.md in front of the shop of docs/SHOP_ON_A_SERVER.md. The computers of GitHub have
// nginx. Elsewhere, this skips itself without it.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import test from 'node:test';

import { buyReport } from '../test-support/buy-report.mjs';
import { ROOT, createLab, createProject, programsOf } from '../test-support/command-lab.mjs';
import { PAYEE, freePort } from '../test-support/workspace.mjs';

const PRICE = '100000', PACKAGES = join(ROOT, 'test-support', 'official-packages', 'node_modules');
const isMissing = spawnSync('nginx', ['-v']).error !== undefined && !(process.env.GITHUB_ACTIONS === 'true' && process.platform === 'linux');

test('the shop of the page sells behind nginx, which limits every visitor', {
  timeout: 120_000, skip: isMissing || !existsSync(PACKAGES) ? 'nginx or the official packages are not installed' : false,
}, async t => {
  const lab = await createLab(t), [PORT, port] = [String(await freePort()), await freePort()], { directory } = lab;
  lab.node.setBalance(10n * BigInt(PRICE));
  const project = createProject(directory, readdirSync(PACKAGES).filter(name => !name.startsWith('.')).map(name => join(PACKAGES, name)));
  mkdirSync(join(project, '.runtime'), { mode: 0o700 });
  writeFileSync(join(project, 'shop.mjs'), programsOf('SHOP_ON_A_SERVER.md', [['z1...', PAYEE]], 'js')[0]);
  const shop = lab.start(join(project, 'shop.mjs'), [], { PORT }, project);
  await shop.ready('Selling');

  // The page has one site. The rest is what every nginx has around its sites, for a user without rights.
  const [, page] = /```nginx\n([\s\S]*?)```/.exec(readFileSync(join(ROOT, 'docs', 'OFFICIAL_X402_SERVER.md'), 'utf8')), folder = join(directory, 'nginx');
  mkdirSync(folder);
  const site = [
    ['listen 443 ssl;', `listen 127.0.0.1:${port} ssl;`], ['http://127.0.0.1:3000;', `http://127.0.0.1:${PORT};`],
    ['/etc/letsencrypt/live/shop.example/fullchain.pem', lab.certPath], ['/etc/letsencrypt/live/shop.example/privkey.pem', lab.server.TLS_KEY_FILE],
  ].reduce((text, [known, own]) => {
    assert.equal(text.split(known).length, 2, known);
    return text.replace(known, own);
  }, page);
  const places = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'].map(name => `${name}_temp_path ${join(folder, name)};`).join(' ');
  writeFileSync(join(folder, 'nginx.conf'), `daemon off; worker_processes 1; pid ${join(folder, 'pid')}; error_log stderr;\nevents {}\nhttp { access_log off; ${places}\n${site}}\n`);
  const nginx = spawn('nginx', ['-e', 'stderr', '-p', folder, '-c', join(folder, 'nginx.conf')], { stdio: 'inherit' });
  t.after(() => nginx.kill());

  const address = `https://127.0.0.1:${port}/report`, repeat = await buyReport(lab, address, PRICE, { keepsReplies: true });
  await repeat();
  // A visitor who asks a hundred times at once gets an offer only for some of these.
  const ask = () => new Promise((resolve, reject) => { get(address, { ca: lab.tls.cert, agent: false }, reply => resolve(reply.resume().statusCode)).once('error', reject); });
  const statuses = Map.groupBy(await Promise.all(Array.from({ length: 100 }, ask)), status => status);
  assert.deepEqual([...statuses.keys()].sort(), [402, 429]);
  assert(statuses.get(429).length > 50, `${statuses.get(429).length} of 100`);
  await shop.stop();
});
