// Synthetic inputs for the native issued provider tests. Every key, payment and
// chain observation here is disposable test data, and the facilitator never
// publishes a transaction. No node, wallet or live payment is involved.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:https';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sdk from 'znn-typescript-sdk';

import { createApiCreditServicePacing } from '../src/api-credit-service-pacing.js';
import { canonicalJson, paymentIntentDigest } from '../src/canonical.js';
import {
  bindIssuedProviderOperatorBootstrap,
  decodeIssuedProviderOperatorBootstrap,
} from '../src/issued-provider-operator-bootstrap.js';
import { officialFundingPostCustodyRecordDigest } from '../src/official-funding-post-custody-record.js';
import { deriveServiceCreditResourceBinding } from '../src/service-credit-activation.js';
import {
  createServiceCreditCapabilitySigningBytes,
  deriveServiceCreditCapabilityCommitment,
} from '../src/service-credit-capability.js';
import { SERVICE_CREDIT_HTTP_PATH, SERVICE_CREDIT_HTTP_ROUTE_ID } from '../src/service-credit-http.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import {
  captureOriginalFundingGrantRoute, createOriginalFundingGrantWireRequest,
} from '../src/service-credit-original-grant-http-binding.js';
import { ServiceCreditSqliteStore } from '../src/service-credit-sqlite-store.js';
import { SettlementJournal } from '../src/settlement-journal.js';
import {
  openZenonFundingIntakeOfficialCustodySqliteStore,
} from '../src/service-credit-zenon-funding-intake-sqlite-store.js';
import {
  createZenonFundingObservationProducer,
} from '../src/service-credit-zenon-funding-observation-producer.js';
import {
  openZenonFundingObserverSqliteStore,
} from '../src/service-credit-zenon-funding-observer-sqlite-store.js';
import {
  createZenonFundingProviderAttestationSigningBytes,
  parseZenonFundingProviderAttestationAuthorityRecord,
} from '../src/service-credit-zenon-funding-provider-attestation.js';
import { issuedFundingGrantBoundRowDigest } from '../src/x402-issued-funding-grant-recovery.js';
import {
  createOwnedIssuedFundingGrantNativeApplication,
} from '../src/x402-issued-funding-grant-owned-native-application.js';
import { decodeB64Json, encodeB64Json, HEADERS } from '../src/x402-wire.js';
import {
  OPERATOR_TRUST_ACKNOWLEDGEMENT,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE,
  OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
  TESTNET_LIVE_ACKNOWLEDGEMENT,
} from '../src/zenon/operator-trusted-testnet-profile.js';
import { computeBlockHash } from '../src/zenon-payment.js';

/** One grant pays for exactly this many requests. */
export const REQUESTS = 100;

const F = Object.freeze;
const CHAIN = structuredClone(OPERATOR_TRUSTED_PUBLIC_TESTNET_CHAIN_PROFILE);
const CONFIRMATIONS = 3;
const now = F(() => Date.now());
const sha256 = value => createHash('sha256').update(value).digest('hex');
const digest = (domain, value) => `sha256:${sha256(`${domain}\0${canonicalJson(value)}`)}`;
const momentumHash = height => sha256(`synthetic momentum ${height}`);

function ed25519() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return F({ privateKey, publicKey: raw.toString('base64url') });
}

const privateKey = byte => Buffer.alloc(32, byte);

function withKey(byte, use) {
  const key = sdk.KeyPair.fromPrivateKey(privateKey(byte));
  try { return use(key); } finally { key.clear(); }
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') Object.values(value).forEach(deepFreeze);
  return F(value);
}

const ATTESTOR = ed25519();
const CAPABILITY = ed25519();
const PAYER = withKey(17, key => key.getAddress().toString());
export const PAYEE = withKey(18, key => key.getAddress().toString());
export const PAYER_KEY = F({
  privateKey: privateKey(17), publicKey: withKey(17, key => Buffer.from(key.getPublicKey()).toString('base64')),
});

const AUTHORITY_RECORD = canonicalJson({
  authorityRecordVersion: 1,
  authorityProfileId: 'zenon.provider-attestation',
  authorityProfileVersion: 1,
  verifierVersion: 1,
  providerAuthorityId: 'provider.synthetic',
  generationId: 'provider.synthetic.generation',
  generationVersion: 1,
  keyId: 'provider.synthetic.key',
  algorithm: 'Ed25519',
  publicKey: ATTESTOR.publicKey,
  network: 'zenon:testnet',
  chainProfile: CHAIN,
  observerPolicy: { policyId: 'zenon.injected-observer', policyVersion: 1, verifierVersion: 1 },
  confirmationPolicy: {
    policyId: 'zenon.authenticated-momentum-inclusion',
    policyVersion: 1,
    minimumConfirmations: CONFIRMATIONS,
  },
  bootstrapCheckpoint: { height: 10, hash: momentumHash(10) },
  sourcePolicyCommitment: `sha256:${sha256('synthetic source policy')}`,
  maximumAttestationBytes: 4_096,
  maximumCanonicalBytes: 524_288,
  maximumInitialAgeSeconds: 300,
  maximumFutureSkewSeconds: 5,
  maximumValiditySeconds: 300,
});
const AUTHORITY = parseZenonFundingProviderAttestationAuthorityRecord(AUTHORITY_RECORD);
const SOURCE = deepFreeze({
  sourcePolicyCommitment: AUTHORITY.sourcePolicyCommitment,
  authorityGeneration: structuredClone(AUTHORITY.authorityGeneration),
  chainProfile: structuredClone(AUTHORITY.chainProfile),
  bootstrapCheckpoint: structuredClone(AUTHORITY.bootstrapCheckpoint),
});

/** A private directory with a one-day certificate for this computer. */
export function createWorkspace(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'issued-provider-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  chmodSync(directory, 0o700);
  mkdirSync(join(directory, 'observers'), { mode: 0o700 });
  const [config, keyPath, certPath] = ['tls.cnf', 'tls-key.pem', 'tls-cert.pem'].map(name => join(directory, name));
  writeFileSync(config, [
    '[req]', 'prompt=no', 'distinguished_name=dn', 'x509_extensions=v3',
    '[dn]', 'CN=127.0.0.1',
    '[v3]', 'subjectAltName=IP:127.0.0.1,DNS:localhost', 'basicConstraints=CA:FALSE', 'extendedKeyUsage=serverAuth', '',
  ].join('\n'), { mode: 0o600 });
  const generated = spawnSync('/usr/bin/openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-sha256', '-nodes',
    '-days', '1', '-keyout', keyPath, '-out', certPath, '-config', config, '-extensions', 'v3',
  ], { env: {}, encoding: 'utf8', timeout: 15_000 });
  assert.equal(generated.status, 0, generated.stderr);
  return F({ directory, keyPath, certPath, tls: readTls({ keyPath, certPath }) });
}

export function readTls({ keyPath, certPath }) {
  return F({ key: readFileSync(keyPath), cert: readFileSync(certPath) });
}

/** The key and the certificate in the frame that the provider command reads. */
export function tlsFrame({ key, cert }) {
  const sizes = Buffer.alloc(8);
  sizes.writeUInt32BE(key.length, 0);
  sizes.writeUInt32BE(cert.length, 4);
  return Buffer.concat([sizes, key, cert]);
}

export async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject).listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  await new Promise(resolve => { server.close(resolve); });
  return port;
}

/** A complete FRESH profile for the operator decoder, with room for slow disks. */
export function providerProfile(directory, port, expiresAt = now() + 3_600_000) {
  const origin = `https://127.0.0.1:${port}`, resourceUrl = `${origin}/funding`;
  const resourceId = 'resource.synthetic', fundingPolicyId = 'funding.synthetic', offerId = 'offer.synthetic';
  return {
    providerBootstrapVersion: 3,
    applicationMode: 'FRESH',
    serviceStore: {
      databasePath: join(directory, 'service.sqlite'),
      allowedRoot: directory,
      busyTimeoutMs: 1_000,
      maxStateBytes: 4_194_304,
      maxOffers: 1,
      maxGrants: 1,
      maxRequests: REQUESTS,
    },
    intakeStore: {
      databasePath: join(directory, 'intake.sqlite'),
      allowedRoot: directory,
      ledgerDomain: 'provider.synthetic',
      maxChallenges: 1,
    },
    offer: {
      modelVersion: 1,
      providerId: 'provider.synthetic',
      serviceId: 'service.synthetic',
      resourceId,
      resourceBinding: deriveServiceCreditResourceBinding({ resourceId, resourceUrl }),
      offerId,
      offerVersion: 1,
      costPolicyId: 'execution-receipt-unit-v1',
      fundingPolicyId,
      fundingPolicyVersion: 1,
    },
    funding: {
      authorityRecord: AUTHORITY_RECORD,
      terms: {
        fundingPolicyId,
        fundingPolicyVersion: 1,
        totalUnits: REQUESTS,
        expiresAt,
        requirement: {
          scheme: 'exact',
          network: 'zenon:testnet',
          asset: sdk.ZNN_ZTS.toString(),
          amount: '1',
          payTo: PAYEE,
          maxTimeoutSeconds: 60,
          extra: {
            paymentFlow: 'upfront',
            poc: true,
            settlement: 'account-block',
            zenonChain: CHAIN,
            minimumMomentumConfirmations: CONFIRMATIONS,
          },
        },
      },
      selection: {
        offerId,
        offerVersion: 1,
        holderId: PAYER,
        capabilityCommitment: deriveServiceCreditCapabilityCommitment({ publicKey: CAPABILITY.publicKey }),
      },
      resourceUrl,
      pendingObservationMode: 'JOURNAL_ONLY',
      observerRoot: join(directory, 'observers'),
      observerCatchUp: { maximumPageEntries: 2, maximumBackfillSpan: 8, maximumMembersPerMomentum: 4 },
      maxPendingReconciliations: 1,
      maxIntakeAttempts: 1,
      closeBudgetMs: 1_000,
    },
    service: { productId: 'execution-receipt-v1', selectedDurationMs: 30_000 },
    transport: {
      origin,
      generation: { generationId: 'provider.synthetic', generationVersion: 1 },
      bind: { host: '127.0.0.1', port, exclusive: true },
      limits: {
        maxHeaderBytes: 16_384,
        maxHeaderCount: 64,
        maxConcurrentSockets: 8,
        maxConnectionStarts: 1_000,
        maxConcurrentRequests: 8,
        maxRequestStarts: 1_000,
        tlsHandshakeDeadlineMs: 10_000,
        headerDeadlineMs: 10_000,
        requestResponseDeadlineMs: 30_000,
        idleSocketDeadlineMs: 30_000,
        startDeadlineMs: 20_000,
        closeGraceMs: 30_000,
        metricsCounterLimit: 100_000,
      },
    },
    journal: {
      directory: join(directory, 'journal'),
      allowedRoot: directory,
      maxRecords: 1,
      maxFileBytes: 4_194_304,
    },
    chain: {
      selection: {
        profileName: OPERATOR_TRUSTED_PUBLIC_TESTNET_PROFILE_NAME,
        operatorTrustAcknowledgement: OPERATOR_TRUST_ACKNOWLEDGEMENT,
        liveAcknowledgement: TESTNET_LIVE_ACKNOWLEDGEMENT,
      },
      rpcUrl: 'ws://127.0.0.1:35997/',
      rpcTimeoutMs: 1_000,
    },
    recovery: null,
    witness: null,
    executionSetup: {
      ledgerId: 'ledger.synthetic',
      policy: { policyId: 'execution.synthetic', policyVersion: 1, maxDurationMs: 30_000 },
      capacity: REQUESTS,
    },
    control: {
      maxCommands: 8,
      maxLineBytes: 65_536,
      maxInputBytes: 1_048_576,
      maxOutputBytes: 1_048_576,
      closeWaitMs: 1_000,
      operationBudgetMs: 20_000,
    },
  };
}

/**
 * Builds the provider with the same decoder, binder and owned application as
 * its CLI. Only the facilitator is replaced. It accepts the synthetic payment
 * once and reports it as settled, or as pending until the first observation. A
 * test can also supply the clock, and other answers for the next verifications.
 */
export function createProvider(profile, tls, clock = now, pending = false) {
  const calls = { verify: 0, settle: 0, observe: 0 }, answers = [];
  const settled = payment => ({
    success: true, payer: PAYER, transaction: payment.payload.transaction.hash, network: 'zenon:testnet',
  });
  const official = F({
    localFacilitator: F({
      verify: F(async () => {
        calls.verify += 1;
        const answer = answers.shift() ?? { isValid: true, payer: PAYER };
        if (answer instanceof Error) throw answer;
        return answer;
      }),
      settle: F(async payment => {
        calls.settle += 1;
        const { transaction, network } = settled(payment);
        return pending
          ? { success: false, errorReason: 'settlement_pending', transaction, network }
          : settled(payment);
      }),
    }),
    validateChallenge: F(() => {}),
    reconcilePendingSettlement: F(async payment => {
      calls.observe += 1;
      if (!pending) throw new Error('This synthetic settlement is never pending');
      return settled(payment);
    }),
    maxPendingReconciliations: profile.funding.maxPendingReconciliations,
  });
  const prepared = decodeIssuedProviderOperatorBootstrap(canonicalJson(profile));
  const application = createOwnedIssuedFundingGrantNativeApplication(
    bindIssuedProviderOperatorBootstrap(prepared, official, tls, F(clock), null),
  );
  return F({ application, calls, answers });
}

/** An empty request with the framing that the provider accepts. */
function send(method, port, cert, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const call = request({
      host: '127.0.0.1',
      port,
      path,
      method,
      ca: cert,
      agent: false,
      ALPNProtocols: ['http/1.1'],
      headers: { 'Content-Length': '0', Connection: 'close', ...headers },
      timeout: 40_000,
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.once('error', reject);
      response.once('end', () => resolve(F({
        statusCode: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      })));
    });
    call.once('timeout', () => call.destroy(new Error('The provider did not reply')));
    call.once('error', reject);
    call.end();
  });
}

export const post = (...call) => send('POST', ...call);

/**
 * Sends metered requests one at a time with the buyer's own pacing. The
 * provider refuses request starts above its shared limit per second.
 */
export function createServiceClient(port, cert) {
  const pacing = createApiCreditServicePacing();
  return async authorization => {
    assert.equal(await pacing.beforeDispatch(), true);
    const reply = await post(port, cert, SERVICE_CREDIT_HTTP_PATH, { Authorization: authorization });
    pacing.completed();
    return reply;
  };
}

export async function readChallengeHeader(port, cert) {
  const reply = await post(port, cert, '/funding');
  assert.equal(reply.statusCode, 402);
  return reply.headers[HEADERS.PAYMENT_REQUIRED.toLowerCase()];
}

export async function readChallenge(port, cert) {
  return decodeB64Json(await readChallengeHeader(port, cert), { maxEncodedBytes: 8_192 });
}

export async function assertPortReleased(port) {
  await assert.rejects(new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => { socket.destroy(); resolve(); });
    socket.once('error', reject);
  }), { code: 'ECONNREFUSED' });
}

/** Close must confirm that the listener and both stores were released. */
export async function assertCleanClose(application, port) {
  assert.equal(await application.close(), undefined);
  const { phase, held, released, activeOperations } = application.snapshot();
  assert.deepEqual({ phase, held, released, activeOperations },
    { phase: 'CLOSED', held: false, released: true, activeOperations: 0 });
  await assertPortReleased(port);
}

export function signedPayment(challenge) {
  const accepted = challenge.accepts[0], intentDigest = paymentIntentDigest(challenge, accepted);
  const transaction = withKey(17, key => {
    const block = sdk.AccountBlockTemplate.send(
      sdk.Address.parse(accepted.payTo), sdk.TokenStandard.parse(accepted.asset), BigInt(accepted.amount),
    );
    block.chainIdentifier = Number(CHAIN.chainIdentifier);
    block.address = key.getAddress();
    block.height = 1;
    block.momentumAcknowledged = new sdk.HashHeight(sdk.Hash.digest(Buffer.from('synthetic acknowledged')), 1);
    block.data = Buffer.from(intentDigest, 'hex');
    block.nonce = '0000000000000000';
    block.publicKey = key.getPublicKey();
    block.hash = computeBlockHash(block, sdk);
    block.signature = key.sign(block.hash.getBytes());
    return block.toJson();
  });
  return {
    x402Version: challenge.x402Version,
    resource: structuredClone(challenge.resource),
    accepted: structuredClone(accepted),
    payload: { transaction, intentDigest },
  };
}

/** The same payment with a signature that the payer never made. */
export function forgedPayment(payment) {
  const forged = structuredClone(payment);
  forged.payload.transaction.signature = Buffer.alloc(64, 7).toString('base64');
  return forged;
}

/** The operator command opens an existing journal and never creates one. */
export async function initializeJournal(profile) {
  await new SettlementJournal({ ...profile.journal, clock: () => new Date() }).load();
}

/** The grant, its requests and every execution, read from the closed ledger. */
export function readLedger(profile) {
  const store = ServiceCreditSqliteStore.openExisting({ ...profile.serviceStore, deriveCost: F(() => 1), now });
  try { return store.getDurableLedgerSnapshot(); } finally { store.close(); }
}

/** Reads the provider's intake store the way an operator would. */
export function readIntake(profile, read) {
  const store = openZenonFundingIntakeOfficialCustodySqliteStore(profile.intakeStore);
  try { return read(store); } finally { store.close(); }
}

/** The independent pins that an operator records before a restart. */
export function recoveryPins(profile) {
  return readIntake(profile, store => {
    const { rows, outcome } = store.readBoundOfficialSnapshot();
    assert.equal(rows.length, 1);
    return {
      boundRowDigest: issuedFundingGrantBoundRowDigest(rows[0]),
      outcomeRecordDigest: officialFundingPostCustodyRecordDigest(outcome),
    };
  });
}

export function openObserver(profile, binding) {
  return openZenonFundingObserverSqliteStore({
    databasePath: join(profile.funding.observerRoot, binding.observerFileName),
    allowedRoot: profile.funding.observerRoot,
    expectedRecordKey: binding.observerRecordKey,
    authorityRecord: AUTHORITY_RECORD,
  });
}

function momentum(height, content = []) {
  return {
    version: 1,
    chainIdentifier: Number(CHAIN.chainIdentifier),
    hash: momentumHash(height),
    previousHash: momentumHash(height - 1),
    height,
    timestamp: height,
    data: '',
    content,
    changesHash: sha256('synthetic changes'),
    publicKey: '',
    signature: '',
    producer: PAYEE,
  };
}

/** Includes the payment at height 11 and reports momentums up to height 14. */
function observation(state, transaction) {
  const header = { address: transaction.address, hash: transaction.hash, height: transaction.height };
  const list = [];
  const through = Math.min(14, state.checkpoint.height + state.catchUp.maximumPageEntries);
  for (let height = state.checkpoint.height + 1; height <= through; height += 1) {
    list.push(momentum(height, height === 11 ? [header] : []));
  }
  const confirmationDetail = {
    numConfirmations: 4, momentumHeight: 11, momentumHash: momentumHash(11), momentumTimestamp: 11,
  };
  return {
    checkpoint: momentum(state.checkpoint.height),
    frontier: momentum(14),
    momentums: { count: list.length, list },
    accountBlock: { ...structuredClone(transaction), confirmationDetail },
    inclusionMomentum: momentum(11, [header]),
  };
}

/** Records the synthetic inclusion and the provider's signed attestation. */
export function attestFunding(observer, transaction) {
  const producer = createZenonFundingObservationProducer(F({
    fundingObserverStore: observer,
    authorityRecord: AUTHORITY_RECORD,
    sourceBinding: SOURCE,
    limits: F({ maximumReplyBytes: 65_536, maximumContentHeaders: 4 }),
  }));
  for (const status of ['INCLUDED_BELOW_THRESHOLD', 'THRESHOLD_OBSERVED']) {
    const { state } = observer.load();
    assert.equal(producer.apply(F({
      expectedRevision: state.revision,
      sourceBinding: SOURCE,
      reply: JSON.stringify(observation(state, transaction)),
    })).observerStatus, status);
  }
  const attestation = observer.peekPreparedAttestation();
  const { attestationId } = attestation;
  const issuedAt = Math.floor(now() / 1_000), validUntil = issuedAt + 120;
  const message = createZenonFundingProviderAttestationSigningBytes({ request: attestation, issuedAt, validUntil });
  const committed = observer.commitAuthenticatedEnvelope({
    expectedObserverRevision: observer.load().state.revision,
    expectedOutboxRevision: 1,
    attestationId,
    envelope: {
      envelopeVersion: 1,
      attestationId,
      keyId: AUTHORITY.keyId,
      issuedAt,
      validUntil,
      signature: sign(null, message, ATTESTOR.privateKey).toString('base64url'),
    },
    nowEpochSeconds: issuedAt,
  });
  assert.equal(committed.disposition, 'READY');
}

/** Attests the inclusion of an accepted payment, as the provider's own observer would. */
export function attestPayment(profile, payment) {
  const [{ binding }] = readIntake(profile, store => store.loadBound());
  const observer = openObserver(profile, binding);
  try { attestFunding(observer, payment.payload.transaction); } finally { observer.close(); }
  return { observerFileName: binding.observerFileName, recordKey: binding.observerRecordKey };
}

/** Attests the inclusion of an accepted payment and activates its one grant. */
export async function activateFunding(application, profile, payment) {
  const [{ binding }] = readIntake(profile, store => store.loadBound());
  const observer = openObserver(profile, binding);
  try {
    attestFunding(observer, payment.payload.transaction);
    application.selectOriginalActivationObserver({
      observerFileName: binding.observerFileName, recordKey: binding.observerRecordKey,
    });
    const { status, grantId } = await application.activateOriginalCommittedFunding(observer);
    assert.equal(status, 'ADMITTED');
    return F({ grantId });
  } finally { observer.close(); }
}

/** Pays once and activates the grant. */
export async function fundProvider(application, profile, port, cert) {
  const payment = signedPayment(await readChallenge(port, cert));
  const funding = { [HEADERS.PAYMENT_SIGNATURE]: encodeB64Json(payment) };
  assert.equal((await post(port, cert, '/funding', funding)).statusCode, 202);
  return activateFunding(application, profile, payment);
}

/** Runs a file next to this one until it ends as expected and returns its JSON output. */
export function runSupportProcess(name, input, expected) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-addons', fileURLToPath(new URL(name, import.meta.url)), ...input], {
      env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000,
    });
    const output = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8').on('data', text => { output[stream] += text; });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if ((signal ?? code) === expected) resolve(JSON.parse(output.stdout));
      else reject(new Error(`${name} ended with ${signal ?? code}\n${output.stderr}`));
    });
  });
}

/** Kills a funded provider during a request. Returns its headers and the profile for a restart. */
export async function interruptProvider({ directory, keyPath, certPath }, port) {
  const left = await runSupportProcess(
    'issued-provider-crash-child.mjs', [directory, String(port), keyPath, certPath], 'SIGKILL',
  );
  return F({ ...left, profile: { ...left.profile, applicationMode: 'RECORDED', recovery: recoveryPins(left.profile) } });
}

/** The holder's proof for one request, signed with the capability key. */
function capabilityProof(request) {
  const signature = sign(null, createServiceCreditCapabilitySigningBytes(request), CAPABILITY.privateKey);
  const { grantId, requestId, maxCostUnits } = request;
  return {
    proofVersion: 1, grantId, requestId, publicKey: CAPABILITY.publicKey, maxCostUnits, signature: signature.toString('base64url'),
  };
}

/** The holder's signed Authorization header for one metered request. */
export function serviceAuthorization(grantId, requestId) {
  const proof = capabilityProof({
    modelVersion: 1,
    grantId,
    requestId,
    method: 'POST',
    routeId: SERVICE_CREDIT_HTTP_ROUTE_ID,
    canonicalBodyDigest: `sha256:${sha256('')}`,
    selectedContentType: 'application/json',
    maxCostUnits: 1,
  });
  return `ServiceCredit ${Buffer.from(canonicalJson(proof)).toString('base64url')}`;
}

/** The holder's signed query for the grant that a payment bought. */
export function grantQuery(profile, payment) {
  const { resource, accepted: { network, asset, amount, payTo, extra }, payload } = payment;
  const { offerId, offerVersion, holderId, capabilityCommitment } = profile.funding.selection;
  const paymentResourceDigest = digest('zenon-x402-service-credit-payment-resource-v1', resource);
  const query = {
    queryVersion: 1,
    requestId: 'grant.lookup',
    originalFunding: {
      transactionId: `zenontx:${payload.transaction.hash}`,
      network,
      chainProfile: extra.zenonChain,
      asset,
      amount,
      payee: payTo,
      offerId,
      offerVersion,
      holderId,
      capabilityCommitment,
      paymentResourceDigest,
      paymentRequirementDigest: digest('zenon-x402-service-credit-payment-requirement-v1', payment.accepted),
      paymentIntentDigest: `sha256:${payload.intentDigest}`,
      grantFundingCommitment: `sha256:${resource.tags[1]}${resource.tags[2]}`,
    },
  };
  const { request } = captureServiceCreditOriginalFundingGrantQuery(query);
  return { query, digest: request.canonicalBodyDigest, proof: capabilityProof(request) };
}

/** Asks the provider for that grant. A test can replace parts of the holder's proof. */
export function lookUpGrant(profile, port, cert, payment, change = {}) {
  const { query, proof } = grantQuery(profile, payment);
  const route = captureOriginalFundingGrantRoute(profile.funding.resourceUrl, query.originalFunding.paymentResourceDigest);
  const { headers } = createOriginalFundingGrantWireRequest(route, query, { ...proof, ...change });
  return send('GET', port, cert, route.requestTarget, headers);
}
