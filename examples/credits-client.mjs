// Asks a seller of credits. It buys a credit first if it has none, or if it is used up.
//
//   node examples/credits-client.mjs <address of the credits> <address> [limit in atomic units, 1 by default]
//
// The credit stays in `.runtime/credit.json`. The settings and the wallet are those of
// `npm run buyer`. See docs/CREDITS.md.
import { mkdirSync } from 'node:fs';

import { loadDotEnv } from '../src/env.js';
import { explainFailure } from '../src/explain-failure.js';
import { plainLines } from '../src/plain-text.js';
import { createZenonCreditFetch } from '../src/zenon-credit-fetch.js';
import { resolveZenonAsset } from '../src/zenon-payment.js';

try {
  loadDotEnv();
  const [credits, address, limit = '1'] = process.argv.slice(2);
  mkdirSync('.runtime', { recursive: true, mode: 0o700 });
  const ask = createZenonCreditFetch({
    credits, file: '.runtime/credit.json',
    limits: { [await resolveZenonAsset(process.env.ZENON_ASSET || 'ZNN')]: { payment: limit, day: process.env.ZENON_DAILY_LIMIT || undefined } },
  });
  const reply = await ask(address);
  console.log(reply.status, plainLines(await reply.text()));
} catch (error) {
  // Nothing is paid after a refusal of the limit, and the same command would only meet it again.
  const next = {
    spending_limit: '. The third value of this command is the limit for one payment, and ZENON_DAILY_LIMIT the one for 24 hours', credit_lost: '', credit_file_broken: '',
  }[error.code] ?? '. The same command continues, and it does not pay twice';
  console.error(`Stopped: ${explainFailure(error) ?? error.message}${next}.`);
  process.exitCode = 1;
}
