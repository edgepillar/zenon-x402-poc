import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { canonicalJson } from './canonical.js';
import { decodeB64Json, validateActiveUpfrontRequirement } from './x402-wire.js';
import { captureBuyerOriginalRecoverySelection } from './buyer-original-recovery-client.js';
import { captureOriginalServiceRequestCustody, snapshotOriginalServiceRequestCustodyPolicy, snapshotOriginalServiceRequestCustodyKey } from './service-credit-original-request-custody-contract.js';

const F = Object.freeze, DESC = Object.getOwnPropertyDescriptor, OWN = Object.hasOwn, PROFILES = new WeakMap();
const HISTORIES = new WeakMap(), QUARANTINED = new WeakMap();
export const RECORDED_HISTORY_LINE_BYTES = 262144;
function fail() { throw new TypeError('API_CREDIT_RECOVERY_PROFILE'); }
function fields(value, names) {
  if (value === null || typeof value !== 'object' || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype
      || Reflect.ownKeys(value).length !== names.length) fail();
  const out = {};
  for (const name of names) { const d = DESC(value, name); if (!d?.enumerable || !OWN(d, 'value')) fail(); out[name] = d.value; }
  return out;
}
function freezeJson(value, depth = 0, budget = { nodes: 4096 }) {
  if (--budget.nodes < 0 || depth > 16) fail();
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return;
  if (typeof value === 'number') { if (!Number.isSafeInteger(value) || Object.is(value, -0)) fail(); return; }
  if (typeof value !== 'object') fail();
  for (const v of Object.values(value)) freezeJson(v, depth + 1, budget); F(value);
}
function path(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 4096 || value.length < 2 || /[\x00-\x1f\x7f]/.test(value)
      || Buffer.from(value).toString('utf8') !== value || !isAbsolute(value) || resolve(value) !== value) fail(); return value;
}
function inside(root, value) { const r = relative(root, value); return r !== '' && r !== '..' && !r.startsWith('../') && !isAbsolute(r); }
function integer(n, minimum, maximum) { if (!Number.isSafeInteger(n) || Object.is(n, -0) || n < minimum || n > maximum) fail(); return n; }
function parse(text, maximum) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maximum || Buffer.from(text).toString('utf8') !== text) fail();
  let raw; try { raw = JSON.parse(text); freezeJson(raw); } catch { fail(); }
  if (canonicalJson(raw) !== text) fail();
  return raw;
}
function checkProof(proof) {
  if (typeof proof !== 'string' || !proof.startsWith('ServiceCredit ') || proof.length <= 14 || Buffer.byteLength(proof) > 1024
      || Buffer.from(proof).toString('utf8') !== proof || /[\r\n\0]/.test(proof)) fail();
}
/** One original, its independently retained exact funding bytes/pins, and the
 * existing service proof. No wallet key, module, callback, new grant or store.
 * Captured secret strings are not persisted/echoed; erasure is not promised. */
export function decodeApiCreditRecoveryInspectionProfile(text) {
  if (arguments.length !== 1) fail();
  return decodeOriginal(text, false);
}

// Only an explicit single recorded-result request may select the held path.
// Ordinary inspections, histories and the proof-free V2 funding query stay separate.
export function decodeApiCreditRecordedResultProfile(text) {
  if (arguments.length !== 1) fail();
  return decodeOriginal(text, true);
}

function decodeOriginal(text, recorded) {
  const raw = parse(text, 65536);
  const held = recorded && raw?.recoveryInspectionVersion === 2;
  const names = ['recoveryInspectionVersion', 'selection', 'payerOptions', 'backendOptions', 'requestKey', 'authorizationHeader'];
  const c = fields(raw, held ? [...names, 'originalRequestJson'] : names);
  if (c.recoveryInspectionVersion !== (held ? 2 : 1)) fail();
  const selection = captureBuyerOriginalRecoverySelection(c.selection);
  const challenge = decodeB64Json(selection.paymentRequiredHeader, { maxEncodedBytes: 5464, maxDecodedBytes: 4096 });
  if (challenge.accepts.length !== 1) fail(); validateActiveUpfrontRequirement(challenge.accepts[0]);
  const payer = fields(c.payerOptions, ['databasePath', 'allowedRoot', 'fundingResourceUrl', 'custodyPolicy', 'selectedGrantId', 'deadlineMs']);
  const root = path(payer.allowedRoot), payerPath = path(payer.databasePath), backend = fields(c.backendOptions, ['databasePath', 'limits']);
  const backendPath = path(backend.databasePath);
  if (!inside(root, payerPath) || !inside(root, backendPath) || dirname(payerPath) !== root || dirname(backendPath) !== root
      || ['', '-wal', '-shm', '-journal'].some(s => payerPath === backendPath + s || backendPath === payerPath + s)
      || payer.fundingResourceUrl !== selection.originalPayment.resourceUrl || payer.selectedGrantId !== selection.selectedGrantId) fail();
  const policy = snapshotOriginalServiceRequestCustodyPolicy(payer.custodyPolicy, payer.fundingResourceUrl);
  const key = snapshotOriginalServiceRequestCustodyKey(c.requestKey); if (key.grantId !== selection.selectedGrantId) fail();
  integer(payer.deadlineMs, 1, 60000);
  const limits = fields(backend.limits, ['busyTimeoutMs', 'maxStateBytes', 'maxOffers', 'maxGrants', 'maxRequests']);
  integer(limits.busyTimeoutMs, 1, 5000); integer(limits.maxStateBytes, 512, 1048576);
  for (const n of ['maxOffers', 'maxGrants', 'maxRequests']) integer(limits[n], 1, 1024);
  const proof = c.authorizationHeader;
  checkProof(proof);
  const manifest = F({ inspectionVersion: 1, payerDatabasePath: payerPath, backendDatabasePath: backendPath, allowedRoot: root,
    fundingResourceUrl: payer.fundingResourceUrl, custodyPolicy: policy, selectedGrantId: selection.selectedGrantId,
    deadlineMs: payer.deadlineMs, requestKey: key, expectedCheckpointPins: selection.originalPayment.expectedPins, backendLimits: F(limits) });
  if (held) {
    const { resourceUrl, serializedCheckpoint, expectedPins } = selection.originalPayment;
    const original = captureOriginalServiceRequestCustody({
      originalRequestJson: c.originalRequestJson, originalBodyBase64: '', serviceResourceUrl: policy.serviceResourceUrl,
    }, { fundingResourceUrl: resourceUrl, paymentHash: expectedPins.binding.paymentHash, network: challenge.accepts[0].network });
    if (key.grantId !== original.grantId || key.requestId !== original.requestId) fail();
    const selectionDigest = createHash('sha256').update(text).digest('hex');
    const token = F({ recoveryInspectionVersion: 2, requestKey: key, selectionDigest, release: F(() => { QUARANTINED.delete(token); }) });
    QUARANTINED.set(token, F({ manifest, original, serializedCheckpoint, selectionDigest, authorizationHeader: proof }));
    return token;
  }
  const state = { manifest, selection, authorizationHeader: proof, consumed: false, released: false };
  const release = F(function release() { if (arguments.length !== 0) fail(); if (state.released) return;
    state.released = true; state.manifest = null; state.selection = null; state.authorizationHeader = null; });
  const out = F({ recoveryInspectionVersion: 1, requestKey: key, release }); PROFILES.set(out, state); return out;
}
export function isApiCreditQuarantinedResultProfile(token) {
  return arguments.length === 1 && QUARANTINED.has(token);
}
export function consumeApiCreditQuarantinedResultProfile(token) {
  if (arguments.length !== 1 || !QUARANTINED.has(token)) fail();
  const item = QUARANTINED.get(token);
  QUARANTINED.delete(token);
  return item;
}
export function consumeApiCreditRecoveryInspectionProfile(profile) {
  if (arguments.length !== 1 || profile === null || typeof profile !== 'object' || types.isProxy(profile)) fail();
  const state = PROFILES.get(profile); if (!state || state.consumed || state.released) fail(); state.consumed = true;
  return F({ manifest: state.manifest, authorizationHeader: state.authorizationHeader,
    serializedCheckpoint: state.selection.originalPayment.serializedCheckpoint });
}
export function releaseApiCreditRecoveryInspectionProfile(profile) {
  if (arguments.length !== 1 || profile === null || typeof profile !== 'object' || types.isProxy(profile) || !PROFILES.has(profile)) fail();
  profile.release();
}

// Decode the shared payment, store paths and policies once with the V1
// decoder. Each subsequent item can replace only the request ID and proof.
export function decodeApiCreditRecordedHistoryProfile(text) {
  if (arguments.length !== 1) fail();
  const raw = parse(text, RECORDED_HISTORY_LINE_BYTES);
  const { recordedHistoryVersion, selection, payerOptions, backendOptions, requests } = fields(raw,
    ['recordedHistoryVersion', 'selection', 'payerOptions', 'backendOptions', 'requests']);
  if (recordedHistoryVersion !== 1 || !Array.isArray(requests) || requests.length < 1 || requests.length > 100) fail();
  const shared = { recoveryInspectionVersion: 1, selection, payerOptions, backendOptions };
  const sharedBytes = Buffer.byteLength(canonicalJson(shared));
  const items = [], ids = new Set();
  for (const entry of requests) {
    const { requestId, authorizationHeader } = fields(entry, ['requestId', 'authorizationHeader']);
    const requestKey = snapshotOriginalServiceRequestCustodyKey(F({ grantId: selection?.selectedGrantId, requestId }));
    checkProof(authorizationHeader);
    // Joining two JSON objects replaces the two inner braces with a comma.
    const part = { requestKey, authorizationHeader };
    if (ids.has(requestId) || sharedBytes + Buffer.byteLength(canonicalJson(part)) - 1 > 65536) fail();
    ids.add(requestId);
    if (items.length === 0) {
      const first = decodeApiCreditRecoveryInspectionProfile(canonicalJson({ ...shared, ...part }));
      try { items.push(consumeApiCreditRecoveryInspectionProfile(first)); }
      finally { releaseApiCreditRecoveryInspectionProfile(first); }
    } else {
      const { manifest, serializedCheckpoint } = items[0];
      items.push(F({ manifest: F({ ...manifest, requestKey }), serializedCheckpoint, authorizationHeader }));
    }
  }
  const requestKeys = F(items.map(item => item.manifest.requestKey));
  const token = F({ requestKeys, release: F(() => { HISTORIES.delete(token); }) });
  HISTORIES.set(token, F(items));
  return token;
}

export function consumeApiCreditRecordedHistoryProfile(token) {
  if (arguments.length !== 1 || !HISTORIES.has(token)) fail();
  const items = HISTORIES.get(token);
  HISTORIES.delete(token);
  return items;
}
