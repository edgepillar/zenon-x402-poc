// Runs a Zenon network that exists only on this computer, to try a shop and a buyer without coins.
//
//   node examples/practice-network.mjs practice
//   node examples/practice-network.mjs practice 3000
//
// It makes the folder `practice` with the settings, a wallet with coins and a certificate. Programs that
// start in this folder trade with each other. The network stays in it too, so the next start goes on from
// there. Remove the folder to begin anew. With the port of your shop behind it, the command also adds the
// HTTPS that a payment needs. `PRACTICE_MOMENTUM_SECONDS=10` makes the network as slow as the real one.
// See docs/PRACTICE_NETWORK.md.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { envInt } from '../src/env.js';
import { explainFailures } from '../src/explain-failure.js';
import { startLocalHttps } from '../src/local-https.js';
import { startPracticeNetwork } from '../src/practice-network.js';
import { showAmount } from '../src/zenon-test-wallet.js';

explainFailures();
const [folder, shopPort, ...rest] = process.argv.slice(2);
if (folder === undefined || !/^\d+$/.test(shopPort ?? '1') || rest.length > 0) {
  console.error('Usage: node examples/practice-network.mjs <folder> [port of your shop]');
  process.exit(1);
}
const file = name => join(folder, name), state = file('network.json'), isNew = !existsSync(state);

const saved = isNew ? undefined : JSON.parse(readFileSync(state, 'utf8'));
// The settings in the folder name the port, so it stays the same.
const port = saved?.port ?? envInt('PRACTICE_NETWORK_PORT', 8406);
const network = await startPracticeNetwork({
  port,
  momentumSeconds: envInt('PRACTICE_MOMENTUM_SECONDS', 1),
  saved,
  onPayment({ amount, asset, payer, payTo }) {
    save();
    console.log(`${new Date().toLocaleTimeString('sv')}  ${showAmount(amount, asset)} from ${payer} to ${payTo}`);
  },
});

/** A stop in between leaves the file from before. */
function save() {
  writeFileSync(`${state}.new`, JSON.stringify({ ...network.state(), port }), { mode: 0o600 });
  renameSync(`${state}.new`, state);
}

if (isNew) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const settings = { ...network.settings, ZENON_AMOUNT: '100000', TLS_CERT_FILE: 'tls-cert.pem', TLS_KEY_FILE: 'tls-key.pem', NODE_EXTRA_CA_CERTS: 'tls-cert.pem' };
  const lines = Object.entries(settings).map(([name, value]) => `${name}="${value}"\n`);
  writeFileSync(file('.env'), `# A network for practice, only on this computer. Its coins exist nowhere else.\n${lines.join('')}`, { mode: 0o600, flag: 'wx' });
  writeFileSync(file('tls-key.pem'), network.tls.key, { mode: 0o600 });
  writeFileSync(file('tls-cert.pem'), network.tls.cert);
// A folder from 2026 does not have this line yet.
} else if (existsSync(file('.env')) && !readFileSync(file('.env'), 'utf8').includes('NODE_EXTRA_CA_CERTS')) appendFileSync(file('.env'), 'NODE_EXTRA_CA_CERTS="tls-cert.pem"\n');
save();
const tls = { cert: readFileSync(file('tls-cert.pem')), key: readFileSync(file('tls-key.pem')) };
const front = shopPort === undefined ? null : await startLocalHttps(tls, Number(shopPort), envInt('PRACTICE_HTTPS_PORT', 8443));
if (front !== null) console.log(`Your shop at the port ${shopPort} has the address https://127.0.0.1:${front.address().port}`);
console.log(`A network for practice runs at ${network.settings.ZENON_RPC_URL} until you stop this command`);
console.log(`Start your programs in the folder ${folder}. Its file .env has the settings and a wallet with 1000 ZNN`);
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, async () => {
  save();
  front?.close();
  front?.closeAllConnections();
  await network.stop();
});
