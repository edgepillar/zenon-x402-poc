import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { observeIssuedFunding } from './issued-provider-observer.js';
import { officialFundingPostCustodyRecordDigest } from './official-funding-post-custody-record.js';
import { startOperatorProcess } from './operator-process.js';
import { openZenonFundingIntakeOfficialCustodySqliteStore } from './service-credit-zenon-funding-intake-sqlite-store.js';
import { issuedFundingGrantBoundRowDigest } from './x402-issued-funding-grant-recovery.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECOVERY = 'recovery.json';

/** The key and the certificate in the frame that the provider command reads. */
export function tlsFrame({ key, cert }) {
  const sizes = Buffer.alloc(8);
  sizes.writeUInt32BE(key.length, 0);
  sizes.writeUInt32BE(cert.length, 4);
  return Buffer.concat([sizes, key, cert]);
}

/** Names the settled payment, so that a restarted provider cannot continue with another one. */
export function issuedProviderRecoveryPins({ intakeStore }) {
  const store = openZenonFundingIntakeOfficialCustodySqliteStore(intakeStore);
  try {
    const { rows: [row], outcome } = store.readBoundOfficialSnapshot();
    return {
      boundRowDigest: issuedFundingGrantBoundRowDigest(row),
      outcomeRecordDigest: officialFundingPostCustodyRecordDigest(outcome),
    };
  } finally { store.close(); }
}

/** The profile for the first start, or for a restart after the grant was activated. */
function readProfile(directory) {
  const read = name => JSON.parse(readFileSync(join(directory, name), 'utf8')), profile = read('provider.json');
  if (existsSync(join(directory, RECOVERY))) {
    const funding = { ...profile.funding, pendingObservationMode: 'JOURNAL_ONLY' };
    return { ...profile, applicationMode: 'RECORDED', recovery: read(RECOVERY), funding };
  }
  if (existsSync(profile.intakeStore.databasePath)) {
    throw new Error('it stopped before its grant was active and cannot continue. Set up a new provider');
  }
  return profile;
}

/**
 * Sells the one grant of a provider that `setUpIssuedProvider` created. It starts
 * the provider command, waits for the payment, observes and attests it, activates
 * the grant and serves the buyer until `signal` asks it to stop. Started again, it
 * serves the rest of the grant.
 */
export async function runIssuedProvider({ directory, signal, report = () => {} }) {
  const profile = readProfile(directory), { resourceUrl } = profile.funding;
  const read = name => readFileSync(join(directory, name));
  const stopped = new Promise(resolve => { signal.addEventListener('abort', resolve, { once: true }); });
  const provider = startOperatorProcess({
    cwd: ROOT, entry: 'src/issued-provider-cli.js', secretFlag: '--tls-fd', profile,
    secret: tlsFrame({ key: read('tls-key.pem'), cert: read('tls-cert.pem') }),
  });
  let requests = 0;
  async function operate(operation, argument = null) {
    provider.send({ version: 1, id: String(requests += 1), operation, argument });
    const { outcome, result } = await provider.reply();
    if (outcome !== 'RETURNED') throw new Error(`the provider command did not complete ${operation}`);
    return result;
  }

  async function sell() {
    report(`Waiting for the payment at ${resourceUrl}`);
    const selection = await observeIssuedFunding({
      profile, signal, waitMs: Infinity, attestationKey: createPrivateKey(read('attestation-key.pem')),
      report: ({ status, height }) => report(`${status} at momentum ${height}`),
    });
    const { phase } = await operate('RESUME');
    if (phase !== 'SETTLED') throw new Error(`the payment is not settled: ${phase}`);
    const pins = issuedProviderRecoveryPins(profile), grant = await operate('ACTIVATE', selection);
    writeFileSync(join(directory, RECOVERY), JSON.stringify(pins), { mode: 0o600, flag: 'wx' });
    return grant;
  }

  async function restore() {
    await operate('RESOLVE_INTERRUPTED');
    return operate('ADMIT_ORIGINAL');
  }

  const { outcome } = await provider.reply();
  try {
    if (outcome !== 'RETURNED') throw new Error('the provider command did not start');
    const { status, grantId } = await (profile.recovery === null ? sell() : restore());
    if (status !== 'ADMITTED') throw new Error(`the grant is not active: ${status}`);
    report(`Serving ${grantId} at ${new URL(resourceUrl).origin}`);
    await stopped;
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    // After an error the command may have closed by itself.
    await operate('CLOSE').catch(() => {});
    const { code } = await provider.exit;
    report(code === 0 ? 'Closed' : `The provider command ended with exit code ${code}`);
  }
}
