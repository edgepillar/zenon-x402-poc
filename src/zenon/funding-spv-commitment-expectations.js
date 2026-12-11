import { Buffer } from 'node:buffer';
import { types } from 'node:util';

import { paymentIntentDigest } from '../canonical.js';
import { restoreOriginalPaymentCheckpoint } from '../service-credit-pilot-original-payment-checkpoint.js';
import { captureFundingPostCheckpointRoute } from '../x402-funding-post-checkpoint-route.js';
import {
  decodeB64Json, encodeB64Json, EXPERIMENTAL_LIVE_NETWORK, sameRequirements, sameResource,
  snapshotActiveUpfrontRequirement, validatePaymentPayloadEnvelope, validatePaymentRequired,
  validateZenonChainProfile,
} from '../x402-wire.js';
import { decodeZenonUserSendHashCores } from './dynamic-plasma-json-rpc-read-transport.js';
import { validateZenonUnsignedUserSendHash } from './transaction-planner.js';

const HASH = /^[0-9a-f]{64}$/u;
const ZERO_HASH = '0'.repeat(64);
const HEADER_LIMITS = Object.freeze({ maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
const REQUIRED_TRUST = ['TRUST_CONFIGURED_ANCHOR', 'TRUST_PERSISTED_STATE'];
const KNOWN_TRUST = new Set([
  ...REQUIRED_TRUST, 'TRUST_EXTERNAL_PROTOCOL_PROFILE', 'TRUST_CHECKPOINT_ANCHOR',
  'TRUST_RPC_QUORUM', 'TRUST_EXTERNAL_PRODUCER_SCHEDULE', 'TRUST_RETAINED_WINDOW_DEPTH',
]);

function reject() {
  throw new TypeError('funding_spv_commitment_expectations_rejected');
}

function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) reject();
  return descriptor.value;
}

function record(value, keys) {
  if (value === null || typeof value !== 'object' || types.isProxy(value)) reject();
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== Object.prototype && prototype !== null)
      || Reflect.ownKeys(value).length !== keys.length) reject();
  return Object.fromEntries(keys.map(key => [key, dataProperty(value, key)]));
}

function allowedTrust(value) {
  if (types.isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
      || value.length < REQUIRED_TRUST.length || value.length > KNOWN_TRUST.size
      || Reflect.ownKeys(value).length !== value.length + 1) reject();
  const selected = [];
  for (let index = 0; index < value.length; index++) {
    const assumption = dataProperty(value, index);
    if (!KNOWN_TRUST.has(assumption) || selected.includes(assumption)) reject();
    selected.push(assumption);
  }
  if (!REQUIRED_TRUST.every(assumption => selected.includes(assumption))) reject();
  return Object.freeze(selected);
}

function nonzeroHash(value) {
  return typeof value === 'string' && value.length === 64 && HASH.test(value) && value !== ZERO_HASH;
}

function positiveHeight(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function decodeOriginalHeader(value) {
  const header = decodeB64Json(value, HEADER_LIMITS);
  if (encodeB64Json(header, HEADER_LIMITS) !== value) reject();
  return header;
}

function restoreFundingBlock(serializedCheckpoint, expectedPins, chain) {
  const pins = record(expectedPins, ['binding', 'digests']);
  const checkpoint = restoreOriginalPaymentCheckpoint(serializedCheckpoint, {
    binding: record(pins.binding, ['requestId', 'paymentHash', 'origin', 'contextId']),
    digests: record(pins.digests, ['requestBody', 'paymentPayload', 'paymentRequirements', 'context']),
  });
  const payload = decodeOriginalHeader(checkpoint.originalBytes.paymentPayload);
  const challenge = decodeOriginalHeader(checkpoint.originalBytes.paymentRequirements);
  validatePaymentPayloadEnvelope(payload);
  validatePaymentRequired(challenge);
  const route = captureFundingPostCheckpointRoute(checkpoint.binding.origin + '/funding');
  if (checkpoint.originalBytes.requestBody !== route.originalBodyBase64
      || payload.resource.url !== route.resourceUrl || !sameResource(payload.resource, challenge.resource)
      || challenge.accepts.length !== 1 || !sameRequirements(challenge.accepts[0], payload.accepted)) reject();

  const accepted = snapshotActiveUpfrontRequirement(payload.accepted);
  const intentDigest = paymentIntentDigest(challenge, accepted);
  const block = payload.payload.transaction;
  if (accepted.network !== EXPERIMENTAL_LIVE_NETWORK
      || accepted.extra.zenonChain.chainIdentifier !== chain.chainIdentifier
      || accepted.extra.zenonChain.genesisMomentumHash !== chain.genesisMomentumHash
      || block.chainIdentifier !== Number(chain.chainIdentifier)
      || !nonzeroHash(block.hash) || block.hash !== checkpoint.binding.paymentHash
      || block.toAddress !== accepted.payTo || block.tokenStandard !== accepted.asset
      || block.amount !== accepted.amount
      || payload.payload.intentDigest !== intentDigest
      || block.data !== Buffer.from(intentDigest, 'hex').toString('base64')) reject();

  const signature = block.signature;
  if (typeof signature !== 'string' || signature.length !== 88) reject();
  const signatureBytes = Buffer.from(signature, 'base64');
  if (signatureBytes.length !== 64 || signatureBytes.toString('base64') !== signature) reject();
  // The stored signature is outside the hash preimage. This checks the block
  // fields against its hash and leaves signature authentication to its owner.
  const { accountBlock } = validateZenonUnsignedUserSendHash({ ...block, signature: '' });
  return accountBlock;
}

/**
 * Build the complete one-target expectations for the retained-only SPV query
 * consumer. Select the trust inputs and commitment position independently of
 * the candidate report. This path reads no files and grants no funding or
 * service authority.
 */
export function buildFundingSpvCommitmentExpectations(input) {
  try {
    if (arguments.length !== 1) reject();
    const { serializedCheckpoint, expectedPins, selection } = record(input, [
      'serializedCheckpoint', 'expectedPins', 'selection',
    ]);
    const selected = record(selection, [
      'chainProfile', 'contextFingerprint', 'verificationTip', 'commitmentMomentumHeight',
      'allowedTrustAssumptions',
    ]);
    const chain = record(selected.chainProfile, ['version', 'chainIdentifier', 'genesisMomentumHash']);
    validateZenonChainProfile(chain);
    const tip = record(selected.verificationTip, ['hash', 'height']);
    const momentumHeight = selected.commitmentMomentumHeight;
    if (!nonzeroHash(chain.genesisMomentumHash) || !nonzeroHash(selected.contextFingerprint)
        || !nonzeroHash(tip.hash) || !positiveHeight(tip.height) || !positiveHeight(momentumHeight)
        || momentumHeight > tip.height) reject();
    const allowed = allowedTrust(selected.allowedTrustAssumptions);
    const block = restoreFundingBlock(serializedCheckpoint, expectedPins, chain);
    if (momentumHeight <= block.momentumAcknowledged.height) reject();
    const { address } = decodeZenonUserSendHashCores({
      address: block.address, toAddress: block.toAddress, tokenStandard: block.tokenStandard,
    });

    return Object.freeze({
      schema_version: 1,
      command: 'verify-commitment',
      context_fingerprint: selected.contextFingerprint,
      verification_tip: Object.freeze(tip),
      targets: Object.freeze([Object.freeze({
        scope: 'commitment',
        index: 0,
        momentum_height: momentumHeight,
        account_header: Object.freeze({
          address: Buffer.from(address).toString('hex'),
          height: block.height,
          hash: block.hash,
        }),
      })]),
      required_guarantees: Object.freeze(['CONTENT_INCLUSION']),
      allowed_trust_assumptions: allowed,
    });
  } catch {
    reject();
  }
}

const OBSERVER_SUMMARY_CAP = 1024;
const QUERY_REPORT_CAP = 4 * 1024 * 1024;
const ONE_TARGET_CONSUMER_BYTES = Buffer.byteLength(
  '{"schema_version":1,"status":"matched","category":null,"checked_targets":1}\n',
);

function rejectObservation() {
  throw new TypeError('funding_spv_commitment_observation_rejected');
}

function completedChild(child, stdoutLimit) {
  const { exit_code, elapsed_ns, stdout_bytes, stderr_bytes } = child;
  if (exit_code !== 0 || !Number.isSafeInteger(elapsed_ns) || elapsed_ns < 0
      || !positiveHeight(stdout_bytes) || stdout_bytes > stdoutLimit
      || !Number.isSafeInteger(stderr_bytes) || stderr_bytes < 0) rejectObservation();
  return { exit_code, elapsed_ns, stdout_bytes, stderr_bytes };
}

/**
 * Ask one trusted process owner to run the reviewed SPV observer in local
 * retained-only mode. The owner supplies the actual complete process capture
 * for this invocation. Only the existing SPV consumer interprets query proofs.
 */
export async function observeFundingSpvCommitment(input, runObserver) {
  if (arguments.length !== 2 || typeof runObserver !== 'function' || types.isProxy(runObserver)) {
    rejectObservation();
  }
  const expectations = buildFundingSpvCommitmentExpectations(input);
  const expectationsJson = JSON.stringify(expectations) + '\n';
  try {
    const capture = record(await runObserver(Object.freeze({
      mode: 'LOCAL_RETAINED_ONLY',
      command: expectations.command,
      contextFingerprint: expectations.context_fingerprint,
      expectationsJson,
    })), ['exitCode', 'signal', 'stdoutComplete', 'stderrComplete', 'stdout']);
    const { stdout } = capture;
    if (capture.exitCode !== 0 || capture.signal !== null
        || capture.stdoutComplete !== true || capture.stderrComplete !== true
        || typeof stdout !== 'string' || stdout.length > OBSERVER_SUMMARY_CAP) rejectObservation();

    const output = JSON.parse(stdout);
    const verifier = completedChild(output.verifier, QUERY_REPORT_CAP);
    const consumer = completedChild(output.consumer, ONE_TARGET_CONSUMER_BYTES);
    if (consumer.stdout_bytes !== ONE_TARGET_CONSUMER_BYTES
        || !Number.isSafeInteger(output.elapsed_ns) || output.elapsed_ns < 0) rejectObservation();
    // Compare the complete pinned observer encoding, including the newline.
    // This also refuses duplicate keys, partial captures and RPC/watch fields.
    const expected = {
      schema_version: 1,
      status: 'matched',
      category: null,
      checked_targets: 1,
      elapsed_ns: output.elapsed_ns,
      verifier,
      consumer,
    };
    if (stdout !== JSON.stringify(expected) + '\n') rejectObservation();
  } catch {
    rejectObservation();
  }

  return Object.freeze({
    status: 'CONTENT_INCLUSION_OBSERVED',
    contextFingerprint: expectations.context_fingerprint,
    verificationTip: expectations.verification_tip,
    target: expectations.targets[0],
    authority: 'NONE',
  });
}
