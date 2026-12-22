import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { observeIssuedFunding } from './issued-provider-observer.js';

// The last line of the output is the argument of the provider's ACTIVATE command.
const USAGE = 'usage: node src/issued-provider-observer-cli.js <provider profile> <attestation key, PEM> [seconds to wait]';
const [profilePath, keyPath, seconds = '600'] = process.argv.slice(2);
try {
  if (keyPath === undefined || !/^[1-9][0-9]{0,5}$/.test(seconds)) throw new Error(USAGE);
  const selection = await observeIssuedFunding({
    profile: JSON.parse(readFileSync(profilePath, 'utf8')),
    attestationKey: createPrivateKey(readFileSync(keyPath)),
    waitMs: Number(seconds) * 1_000,
    report: ({ status, height }) => console.error(`${status} at momentum ${height}`),
  });
  console.log(JSON.stringify(selection));
} catch (error) {
  console.error(`Observer stopped: ${error.code ?? error.message}`);
  process.exitCode = 1;
}
