// Writes the settings for the current public testnet into a new file.
//
//   node examples/settings.mjs .env
//   node examples/settings.mjs .env z1...
//
// The address is the one that receives the money of a shop. Buyers need none. Shops and buyers
// never choose a network by themselves. So the file contains statements in your name: that this is
// only a testnet, and that nothing proves which network its node is on.
import { writeFileSync } from 'node:fs';
import * as sdk from 'znn-typescript-sdk';

import { explainFailure } from '../src/explain-failure.js';
import { publicTestnetSettings } from '../src/zenon/public-testnet-settings.js';

const [file, payTo, ...rest] = process.argv.slice(2);
try {
  if (file === undefined || rest.length > 0) throw new Error('Usage: node examples/settings.mjs <file> [address that receives the money]');
  const settings = publicTestnetSettings({});
  if (payTo !== undefined) {
    try { sdk.Address.parse(payTo); } catch { throw new Error(`${payTo} is not a Zenon address`); }
    Object.assign(settings, { ZENON_PAY_TO: payTo, TLS_CERT_FILE: 'tls-cert.pem', TLS_KEY_FILE: 'tls-key.pem' });
  }
  const lines = Object.entries(settings).map(([name, value]) => `${name}=${value}\n`);
  // Many people add the words of their wallet, so only you can read it.
  writeFileSync(file, `# The current public testnet of Zenon. Use it only with test coins.\n${lines.join('')}`, { mode: 0o600, flag: 'wx' });
  console.log(`The settings for the public testnet are in ${file}. Read them: the lines with ACK say what you accept`);
} catch (error) {
  console.error(`Stopped: ${explainFailure(error) ?? error.message}`);
  process.exitCode = 1;
}
