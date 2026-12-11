// Fixed harness boundary. Not the application CLI; no credential is accepted.
import { readSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { TextDecoder } from 'node:util';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../src/canonical.js';
import { captureApiCreditOfferRefusalAcceptanceSelection } from './api-credit-linux-offer-refusal-contract.mjs';
import { selectObserverPreparation } from './api-credit-linux-observer-preparation.mjs';

try {
  if (process.versions.node !== '24.19.0' || process.platform !== 'linux') throw new TypeError('RUNTIME');
  const maximumBytes = 10 * 1024 * 1024;
  const chunks = []; let total = 0;
  for (;;) {
    const chunk = Buffer.alloc(Math.min(65536, maximumBytes + 1 - total));
    const count = readSync(0, chunk);
    if (count === 0) break;
    total += count; if (total > maximumBytes) throw new TypeError('BOUND'); chunks.push(chunk.subarray(0, count));
  }
  const bytes = Buffer.concat(chunks, total);
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const { observerPreparation, ...base } = input;
  const { summary } = captureApiCreditOfferRefusalAcceptanceSelection(base);
  const { providerProfile, providerActivation } = base;
  const { authorityProfile } = selectObserverPreparation(
    { providerProfile, providerActivation, observerPreparation }, process.env.SPV_TASK_SCRATCH, Math.floor(Date.now() / 1000),
  );
  const purchase = JSON.parse(JSON.parse(base.runProfile).purchaseExpectationJson);
  if (canonicalJson(authorityProfile) !== canonicalJson(purchase.authorityProfile)) throw new TypeError('AUTHORITY_PROFILE');
  const observerPreparationPin = {
    bytes: Buffer.byteLength(observerPreparation),
    sha256: createHash('sha256').update(observerPreparation).digest('hex'),
  };
  process.stdout.write(JSON.stringify({ ...summary, observerPreparationPin }) + '\n');
} catch {
  process.stderr.write('API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\n'); process.exitCode = 1;
}
