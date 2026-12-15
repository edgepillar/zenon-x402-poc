import { Buffer } from 'node:buffer';
import { types } from 'node:util';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { canonicalJson, paymentIntentDigest } from './canonical.js';
import { decodeB64Json } from './x402-wire.js';
import { validateZenonUnsignedUserSendHash } from './zenon/transaction-planner.js';
import { createFundingPostOriginalPaymentCheckpointClient } from './x402-original-payment-checkpoint-client.js';
import { restoreOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';
import { captureOriginalServiceRequestCustody, snapshotOriginalServiceRequestCustodyPolicy } from './service-credit-original-request-custody-contract.js';

const F = Object.freeze, D = Object.getOwnPropertyDescriptor, OWN = Object.hasOwn, PROFILES = new WeakMap();
function fail() { throw new TypeError('API_CREDIT_FUNDING_INSPECTION_PROFILE'); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {}; for (const name of names) { const d = D(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail(); out[name] = d.value; } return out;
}
function freezeJson(value, depth = 0, budget = { nodes: 4096 }) {
  if (--budget.nodes < 0 || depth > 16) fail();
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') { if (!Number.isSafeInteger(value) || Object.is(value, -0)) fail(); return; }
  if (typeof value !== 'object') fail(); for (const member of Object.values(value)) freezeJson(member, depth + 1, budget); F(value);
}
function path(value) {
  if (typeof value !== 'string' || value.length < 2 || Buffer.byteLength(value) > 4096 || /[\x00-\x1f\x7f]/.test(value)
      || Buffer.from(value).toString('utf8') !== value || !isAbsolute(value) || resolve(value) !== value) fail(); return value;
}
/** Payer inspection, ready queries and purchased recovery must agree on the
 * original before reading a store or contacting a provider. The POST codec
 * binds the headers and pins. Independently check the UserSend preimage and
 * its economic terms. No signature, work or chain state is authenticated. */
export function captureApiCreditFundingOriginal(originalPayment) {
  if (arguments.length !== 1 || new.target !== undefined) fail();
  const input = fields(originalPayment, ['resourceUrl', 'serializedCheckpoint', 'expectedPins']);
  const pins = fields(input.expectedPins, ['binding', 'digests']);
  const binding = F(fields(pins.binding, ['requestId', 'paymentHash', 'origin', 'contextId']));
  const digests = F(fields(pins.digests, ['requestBody', 'paymentPayload', 'paymentRequirements', 'context']));
  for (const value of [...Object.values(binding), ...Object.values(digests)]) if (typeof value !== 'string') fail();
  const original = F({ ...input, expectedPins: F({ binding, digests }) });
  const checkpoint = restoreOriginalPaymentCheckpoint(original.serializedCheckpoint, original.expectedPins);
  const core = createFundingPostOriginalPaymentCheckpointClient({ ...original,
    readOriginalPaymentCheckpoint: F(function noPreflightReader() { fail(); }) });
  try {
    const accepted = core.selection().requirement;
    const options = { maxEncodedBytes: 5464, maxDecodedBytes: 4096 };
    const required = decodeB64Json(checkpoint.originalBytes.paymentRequirements, options);
    const { payload } = decodeB64Json(checkpoint.originalBytes.paymentPayload, options);
    const tx = payload.transaction;
    if (!OWN(tx, 'signature') || typeof tx.signature !== 'string' || tx.signature.length !== 88) fail();
    const signatureBytes = Buffer.from(tx.signature, 'base64');
    if (signatureBytes.length !== 64 || signatureBytes.toString('base64') !== tx.signature) fail();
    const { accountBlock } = validateZenonUnsignedUserSendHash({ ...tx, signature: '' });
    const intentDigest = paymentIntentDigest(required, accepted);
    if (accountBlock.publicKey === '' || accountBlock.hash !== binding.paymentHash || accountBlock.amount !== accepted.amount
        || accountBlock.tokenStandard !== accepted.asset || accountBlock.toAddress !== accepted.payTo
        || String(accountBlock.chainIdentifier) !== accepted.extra.zenonChain.chainIdentifier
        || payload.intentDigest !== intentDigest || accountBlock.data !== Buffer.from(intentDigest, 'hex').toString('base64')) fail();
    freezeJson(required);
    return F({ original, checkpoint, required, accepted, holderId: accountBlock.address, intentDigest });
  } finally { core.close(); }
}

/** One existing funding original, before any grant/proof is known. Independent
 * bytes/pins are mandatory. No key, service request, backend or new payment. */
export function decodeApiCreditFundingInspectionProfile(text) {
  if (arguments.length !== 1) fail();
  return decode(text, false);
}

/** Only the inspection coordinator accepts a service original. Funding-only
 * consumers must never reinterpret the new selection as a grant query. */
export function decodeApiCreditPayerInspectionProfile(text) {
  if (arguments.length !== 1) fail();
  return decode(text, true);
}

function decode(text, allowQuarantine) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 65536 || Buffer.from(text).toString('utf8') !== text) fail();
  let raw; try { raw = JSON.parse(text); freezeJson(raw); } catch { fail(); }
  if (canonicalJson(raw) !== text) fail();
  const held = allowQuarantine && raw?.fundingInspectionVersion === 2;
  const names = ['fundingInspectionVersion', 'originalPayment', 'payerOptions'];
  const c = fields(raw, held ? [...names, 'originalRequestJson'] : names);
  if (c.fundingInspectionVersion !== (held ? 2 : 1)) fail();
  const { original, checkpoint, accepted: { network } } = captureApiCreditFundingOriginal(c.originalPayment);
  const p = fields(c.payerOptions, ['databasePath', 'allowedRoot', 'custodyPolicy']);
  const root = path(p.allowedRoot), databasePath = path(p.databasePath), inside = relative(root, databasePath);
  if (dirname(databasePath) !== root || inside === '' || inside === '..' || inside.startsWith('../') || isAbsolute(inside)) fail();
  const custodyPolicy = snapshotOriginalServiceRequestCustodyPolicy(p.custodyPolicy, original.resourceUrl);
  const selection = held ? {
    selectionDigest: createHash('sha256').update(text).digest('hex'),
    original: captureOriginalServiceRequestCustody({
      originalRequestJson: c.originalRequestJson, originalBodyBase64: '', serviceResourceUrl: custodyPolicy.serviceResourceUrl,
    }, { fundingResourceUrl: original.resourceUrl, paymentHash: checkpoint.binding.paymentHash, network }),
  } : {};
  const captured = F({ ...selection, databasePath, allowedRoot: root, custodyPolicy, fundingResourceUrl: original.resourceUrl,
    serializedCheckpoint: original.serializedCheckpoint, expectedPins: original.expectedPins, paymentHash: checkpoint.binding.paymentHash,
    challengeHeader: checkpoint.originalBytes.paymentRequirements, paymentHeader: checkpoint.originalBytes.paymentPayload });
  const state = { captured, used: false, released: false };
  const release = F(function release() { if (arguments.length !== 0) fail(); state.released = true; state.captured = null; });
  const checkpointDigest = createHash('sha256').update(captured.serializedCheckpoint).digest('hex');
  const out = held ? F({ fundingInspectionVersion: 2, selectionDigest: selection.selectionDigest, release })
    : F({ fundingInspectionVersion: 1, fundingResourceUrl: captured.fundingResourceUrl, paymentHash: captured.paymentHash, checkpointDigest, release });
  PROFILES.set(out, state); return out;
}
export function consumeApiCreditFundingInspectionProfile(profile) {
  if (arguments.length !== 1 || profile === null || typeof profile !== 'object' || types.isProxy(profile)) fail();
  const state = PROFILES.get(profile); if (!state || state.used || state.released) fail(); state.used = true; return state.captured;
}
export function releaseApiCreditFundingInspectionProfile(profile) {
  if (arguments.length !== 1 || profile === null || typeof profile !== 'object' || types.isProxy(profile) || !PROFILES.has(profile)) fail();
  profile.release();
}
