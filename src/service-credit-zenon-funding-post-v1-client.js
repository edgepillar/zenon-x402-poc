import { Readable } from 'node:stream';
import { types as utilTypes } from 'node:util';

import { preflightZenonPayment } from './zenon-payment.js';
import {
  decodeB64Json,
  encodeB64Json,
  EXPERIMENTAL_LIVE_NETWORK,
  MAX_X402_HEADER_ENCODED_BYTES,
  sameRequirements,
  sameResource,
  validateActiveUpfrontRequirement,
  validatePaymentPayloadEnvelope,
  validatePaymentRequired,
} from './x402-wire.js';

const NATIVE_ABORT_CONTROLLER = AbortController;
const NATIVE_ARRAY = Array;
const ARRAY_IS_ARRAY = NATIVE_ARRAY.isArray;
const NATIVE_BUFFER = Buffer;
const BUFFER_BYTE_LENGTH = NATIVE_BUFFER.byteLength;
const NATIVE_JSON = JSON;
const JSON_STRINGIFY = NATIVE_JSON.stringify;
const NATIVE_OBJECT = Object;
const OBJECT_CREATE = NATIVE_OBJECT.create;
const OBJECT_DEFINE_PROPERTY = NATIVE_OBJECT.defineProperty;
const OBJECT_FREEZE = NATIVE_OBJECT.freeze;
const OBJECT_GET_OWN_PROPERTY_DESCRIPTOR = NATIVE_OBJECT.getOwnPropertyDescriptor;
const OBJECT_GET_PROTOTYPE_OF = NATIVE_OBJECT.getPrototypeOf;
const OBJECT_HAS_OWN = NATIVE_OBJECT.hasOwn;
const OBJECT_PROTOTYPE = NATIVE_OBJECT.prototype;
const NATIVE_PROMISE = Promise;
const PROMISE_PROTOTYPE = NATIVE_PROMISE.prototype;
const PROMISE_THEN = PROMISE_PROTOTYPE.then;
const NATIVE_REFLECT = Reflect;
const REFLECT_APPLY = NATIVE_REFLECT.apply;
const REFLECT_OWN_KEYS = NATIVE_REFLECT.ownKeys;
const NATIVE_URL = URL;
const IS_PROMISE = utilTypes.isPromise;
const IS_PROXY = utilTypes.isProxy;
const IS_DISTURBED = Readable.isDisturbed;
const BYTE_LENGTH = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(
  OBJECT_GET_PROTOTYPE_OF(Uint8Array.prototype), 'byteLength',
).get;
const DEFAULT_FETCH = globalThis.fetch;
const MONOTONIC_NOW = performance.now.bind(performance);
const NATIVE_SET_TIMEOUT = setTimeout;
const NATIVE_CLEAR_TIMEOUT = clearTimeout;
const INTERNAL_FAILURES = new WeakSet();

const CONFIGURATION_REQUIRED_KEYS = OBJECT_FREEZE(['resourceUrl', 'deadlineMs']);
const CONFIGURATION_KEYS = OBJECT_FREEZE([...CONFIGURATION_REQUIRED_KEYS, 'fetchImpl']);
const SUBMISSION_KEYS = OBJECT_FREEZE(['challenge', 'paymentSignatureHeader']);
const CHALLENGE_KEYS = OBJECT_FREEZE([
  'status',
  'resourceUrl',
  'paymentRequiredHeader',
  'paymentRequired',
]);
const MAX_RESOURCE_URL_BYTES = 4096;
const MAX_RESPONSE_HEADER_BYTES = 16 * 1024;
const MAX_RESPONSE_HEADER_PAIRS = 64;
const MAX_RESPONSE_BODY_BYTES = 64;
const MAX_EMPTY_BODY_READS = 64;
// Compare protocol tokens as bytes. A UTF-8 decoder can discard a leading BOM.
const CHALLENGE_BODY = NATIVE_BUFFER.from('Payment Required');
const BOUND_BODY = NATIVE_BUFFER.from('BOUND');
const REJECTED_BODY = NATIVE_BUFFER.from('Bad Request');
const CONFLICT_BODY = NATIVE_BUFFER.from('Conflict');
const MAX_DEADLINE_MS = 60_000;
const REQUEST_TARGET = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+)*$/;
const DOT_SEGMENT = /(?:^|\/)\.{1,2}(?:\/|$)/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8';

export const ZENON_FUNDING_POST_V1_CLIENT_CODES = OBJECT_FREEZE({
  invalidConfiguration: 'ZENON_FUNDING_POST_V1_CLIENT_INVALID_CONFIGURATION',
  invalidInput: 'ZENON_FUNDING_POST_V1_CLIENT_INVALID_INPUT',
  operationInFlight: 'ZENON_FUNDING_POST_V1_CLIENT_OPERATION_IN_FLIGHT',
  challengeUnavailable: 'ZENON_FUNDING_POST_V1_CLIENT_CHALLENGE_UNAVAILABLE',
  paymentRejected: 'ZENON_FUNDING_POST_V1_CLIENT_PAYMENT_REJECTED',
  paymentConflict: 'ZENON_FUNDING_POST_V1_CLIENT_PAYMENT_CONFLICT',
  outcomeUnknown: 'ZENON_FUNDING_POST_V1_CLIENT_OUTCOME_UNKNOWN',
});

export class ZenonFundingPostV1ClientError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ZenonFundingPostV1ClientError';
    this.code = code;
    this.stack = `ZenonFundingPostV1ClientError: ${code}`;
  }
}

function fail(code) {
  const error = new ZenonFundingPostV1ClientError(code);
  INTERNAL_FAILURES.add(error);
  throw error;
}

function immutableDescriptor(value) {
  const descriptor = OBJECT_CREATE(null);
  descriptor.value = value;
  descriptor.enumerable = true;
  descriptor.writable = false;
  descriptor.configurable = false;
  return descriptor;
}

function exactRecord(entries) {
  const value = OBJECT_CREATE(null);
  for (let index = 0; index < entries.length; index += 1) {
    OBJECT_DEFINE_PROPERTY(value, entries[index][0], immutableDescriptor(entries[index][1]));
  }
  return OBJECT_FREEZE(value);
}

function exactDataObject(value, keys, code) {
  if (
    value === null
    || typeof value !== 'object'
    || ARRAY_IS_ARRAY(value)
    || IS_PROXY(value)
  ) fail(code);
  const prototype = OBJECT_GET_PROTOTYPE_OF(value);
  if (prototype !== OBJECT_PROTOTYPE && prototype !== null) fail(code);
  const observed = REFLECT_OWN_KEYS(value);
  if (
    observed.length !== keys.length
    || observed.some(key => typeof key !== 'string' || !keys.includes(key))
  ) fail(code);
  const result = OBJECT_CREATE(null);
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    const descriptor = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(value, key);
    if (
      descriptor === undefined
      || !OBJECT_HAS_OWN(descriptor, 'value')
      || descriptor.enumerable !== true
    ) fail(code);
    result[key] = descriptor.value;
  }
  return result;
}

function deepFreezeJson(value, depth = 0) {
  if (depth > 32 || value === null || typeof value !== 'object') return value;
  if (IS_PROXY(value)) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  const keys = REFLECT_OWN_KEYS(value);
  for (let index = 0; index < keys.length; index += 1) {
    const descriptor = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(value, keys[index]);
    if (descriptor === undefined || !OBJECT_HAS_OWN(descriptor, 'value')) {
      fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
    }
    deepFreezeJson(descriptor.value, depth + 1);
  }
  return OBJECT_FREEZE(value);
}

function byteLength(value) {
  return BUFFER_BYTE_LENGTH(value, 'utf8');
}

function canonicalResourceUrl(value, code) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.length > MAX_RESOURCE_URL_BYTES
    || byteLength(value) > MAX_RESOURCE_URL_BYTES
    || value.includes('\r')
    || value.includes('\n')
    || value.includes('#')
  ) fail(code);
  let parsed;
  try { parsed = new NATIVE_URL(value); } catch { fail(code); }
  if (
    parsed.protocol !== 'https:'
    || parsed.username !== ''
    || parsed.password !== ''
    || parsed.hostname === ''
    || parsed.search !== ''
    || parsed.hash !== ''
    || parsed.href !== value
  ) fail(code);
  const target = parsed.pathname;
  if (
    target === '/'
    || target.length > MAX_RESOURCE_URL_BYTES
    || byteLength(target) > MAX_RESOURCE_URL_BYTES
    || !REQUEST_TARGET.test(target)
    || DOT_SEGMENT.test(target)
  ) fail(code);
  return value;
}

function captureConfiguration(options) {
  const code = ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidConfiguration;
  if (
    options === null
    || typeof options !== 'object'
    || ARRAY_IS_ARRAY(options)
    || IS_PROXY(options)
    || OBJECT_GET_PROTOTYPE_OF(options) !== OBJECT_PROTOTYPE
  ) fail(code);
  const observed = REFLECT_OWN_KEYS(options);
  if (
    observed.length < CONFIGURATION_REQUIRED_KEYS.length
    || observed.length > CONFIGURATION_KEYS.length
    || observed.some(key => typeof key !== 'string' || !CONFIGURATION_KEYS.includes(key))
  ) fail(code);
  const input = OBJECT_CREATE(null);
  for (let index = 0; index < CONFIGURATION_KEYS.length; index += 1) {
    const key = CONFIGURATION_KEYS[index];
    const descriptor = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(options, key);
    if (descriptor === undefined) {
      if (CONFIGURATION_REQUIRED_KEYS.includes(key)) fail(code);
      input[key] = undefined;
      continue;
    }
    if (!OBJECT_HAS_OWN(descriptor, 'value') || descriptor.enumerable !== true) fail(code);
    input[key] = descriptor.value;
  }
  const resourceUrl = canonicalResourceUrl(
    input.resourceUrl,
    ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidConfiguration,
  );
  if (
    !Number.isSafeInteger(input.deadlineMs)
    || input.deadlineMs < 1
    || input.deadlineMs > MAX_DEADLINE_MS
  ) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidConfiguration);
  const fetchImpl = input.fetchImpl === undefined ? DEFAULT_FETCH : input.fetchImpl;
  if (typeof fetchImpl !== 'function') {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidConfiguration);
  }
  return OBJECT_FREEZE({ resourceUrl, deadlineMs: input.deadlineMs, fetchImpl });
}

function parseCanonicalHeader(value, validator, code) {
  try {
    if (
      typeof value !== 'string'
      || value.length === 0
      || value.length > MAX_X402_HEADER_ENCODED_BYTES
      || byteLength(value) > MAX_X402_HEADER_ENCODED_BYTES
      || !BASE64.test(value)
    ) fail(code);
    const decoded = decodeB64Json(value, {
      maxDecodedBytes: MAX_X402_HEADER_ENCODED_BYTES,
      maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES,
    });
    validator(decoded);
    if (encodeB64Json(decoded, { maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES }) !== value) {
      fail(code);
    }
    return decoded;
  } catch (error) {
    if (error instanceof ZenonFundingPostV1ClientError) throw error;
    fail(code);
  }
}

function captureChallenge(value, resourceUrl) {
  const input = exactDataObject(
    value,
    CHALLENGE_KEYS,
    ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput,
  );
  if (input.status !== 'PAYMENT_REQUIRED' || input.resourceUrl !== resourceUrl) {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  }
  const paymentRequired = parseCanonicalHeader(
    input.paymentRequiredHeader,
    validatePaymentRequired,
    ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput,
  );
  try { validatePaymentRequired(input.paymentRequired); }
  catch { fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput); }
  let retainedText;
  let suppliedText;
  try {
    retainedText = JSON_STRINGIFY(paymentRequired);
    suppliedText = JSON_STRINGIFY(input.paymentRequired);
  } catch {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  }
  if (retainedText !== suppliedText) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  if (
    paymentRequired.resource.url !== resourceUrl
    || !ARRAY_IS_ARRAY(paymentRequired.accepts)
    || paymentRequired.accepts.length !== 1
  ) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  try { validateActiveUpfrontRequirement(paymentRequired.accepts[0]); }
  catch { fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput); }
  if (paymentRequired.accepts[0].network !== EXPERIMENTAL_LIVE_NETWORK) {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  }
  return OBJECT_FREEZE({
    paymentRequiredHeader: input.paymentRequiredHeader,
    paymentRequired,
  });
}

function captureSubmission(input, resourceUrl) {
  const values = exactDataObject(
    input,
    SUBMISSION_KEYS,
    ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput,
  );
  const challenge = captureChallenge(values.challenge, resourceUrl);
  const payment = parseCanonicalHeader(
    values.paymentSignatureHeader,
    validatePaymentPayloadEnvelope,
    ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput,
  );
  const requirement = challenge.paymentRequired.accepts[0];
  if (
    payment.x402Version !== challenge.paymentRequired.x402Version
    || !sameRequirements(payment.accepted, requirement)
    || !sameResource(payment.resource, challenge.paymentRequired.resource)
  ) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
  return OBJECT_FREEZE({
    challengeHeader: challenge.paymentRequiredHeader,
    paymentHeader: values.paymentSignatureHeader,
    payment,
    paymentRequired: challenge.paymentRequired,
    requirement,
  });
}

const RESPONSE_HEADER_NAMES = OBJECT_FREEZE([
  'cache-control', 'content-type', 'vary', 'x-content-type-options', 'content-length',
  'content-encoding', 'transfer-encoding', 'trailer',
  'payment-signature', 'payment-response', 'payment-required',
]);

// A missing header must be absent from both views. An unreadable header
// cannot authorize a challenge, a binding or a terminal rejection.
function responseHeaders(headers) {
  if (headers === null || typeof headers !== 'object' || IS_PROXY(headers)) return null;
  const fields = OBJECT_CREATE(null);
  let count = 0;
  let bytes = 0;
  for (const entry of headers.entries()) {
    if (++count > MAX_RESPONSE_HEADER_PAIRS || !ARRAY_IS_ARRAY(entry) || entry.length !== 2) return null;
    const [name, value] = entry;
    if (typeof name !== 'string' || typeof value !== 'string'
        || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) return null;
    bytes += byteLength(name) + byteLength(value) + 4;
    if (bytes > MAX_RESPONSE_HEADER_BYTES) return null;
    const key = name.toLowerCase();
    if (OBJECT_HAS_OWN(fields, key)) return null;
    fields[key] = value;
  }
  const get = headers.get;
  for (const name of RESPONSE_HEADER_NAMES) {
    if (REFLECT_APPLY(get, headers, [name]) !== (fields[name] ?? null)) return null;
  }
  return fields;
}

function responseMetadata(response, resourceUrl, challenge) {
  try {
    if (response === null || typeof response !== 'object' || IS_PROXY(response)
        || response.url !== resourceUrl || response.redirected !== false) return null;
    const status = response.status;
    if (challenge ? status !== 402 : ![202, 400, 409].includes(status)) return null;
    const fields = responseHeaders(response.headers);
    if (!fields || fields['cache-control'] !== 'private, no-store, max-age=0'
        || fields['content-type'] !== TEXT_CONTENT_TYPE || fields.vary !== 'PAYMENT-SIGNATURE'
        || fields['x-content-type-options'] !== 'nosniff'
        || fields['content-encoding'] !== undefined || fields['transfer-encoding'] !== undefined
        || fields.trailer !== undefined || fields['payment-signature'] !== undefined
        || (status !== 202 && fields['payment-response'] !== undefined)
        || !/^(?:0|[1-9]\d*)$/.test(fields['content-length'] ?? '')) return null;
    const expectedLength = Number(fields['content-length']);
    if (!Number.isSafeInteger(expectedLength) || expectedLength > MAX_RESPONSE_BODY_BYTES) return null;
    const paymentRequired = fields['payment-required'];
    if (challenge ? !paymentRequired : paymentRequired !== undefined) return null;
    return { status, expectedLength, paymentRequired, paymentResponse: fields['payment-response'] };
  } catch { return null; }
}

// Only a completed cancellation lets a rejected stream release the client.
// Otherwise the public deadline still applies and the owner cannot infer drain.
async function cancelAndWait(target) {
  try {
    const cancelled = REFLECT_APPLY(target.cancel, target, []);
    if (nativePromise(cancelled)) {
      await cancelled;
      return;
    }
  } catch {}
  await new NATIVE_PROMISE(() => {});
}

async function boundedBody(body, expectedLength) {
  let reader;
  try { reader = REFLECT_APPLY(body.getReader, body, []); } catch {}
  if (reader === null || typeof reader !== 'object' || IS_PROXY(reader)) {
    await cancelAndWait(body);
    fail('BODY_INVALID');
  }
  const bytes = NATIVE_BUFFER.alloc(expectedLength);
  let length = 0;
  let emptyReads = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result === null || typeof result !== 'object' || IS_PROXY(result)) fail('BODY_INVALID');
      const { done, value: chunk } = result;
      if (done === true) {
        if (chunk !== undefined) fail('BODY_INVALID');
        break;
      }
      if (done !== false || !utilTypes.isUint8Array(chunk)) fail('BODY_INVALID');
      // TypedArray.set copies the internal byte count, even if the chunk
      // exposes a different byteLength property.
      const size = REFLECT_APPLY(BYTE_LENGTH, chunk, []);
      if (size > expectedLength - length) fail('BODY_INVALID');
      // Bound no-progress reads too, even if the reader resolves synchronously.
      if (size === 0 && ++emptyReads > MAX_EMPTY_BODY_READS) fail('BODY_INVALID');
      // The reader may reuse its buffer as soon as we ask for another chunk.
      bytes.set(chunk, length);
      length += size;
    }
  } catch (error) {
    await cancelAndWait(reader);
    throw error;
  } finally {
    // EOF or cancellation alone cannot establish that the reader detached.
    // If release is uncertain, only the public deadline may settle.
    let released = false;
    try {
      const result = reader.releaseLock();
      if (nativePromise(result)) observe(result, () => undefined, () => undefined);
      const locked = body.locked;
      released = result === undefined && (locked === undefined || locked === false);
    } catch {}
    if (!released) await new NATIVE_PROMISE(() => {});
  }
  if (length !== expectedLength) fail('BODY_INVALID');
  return bytes;
}

async function readResponse(response, resourceUrl, challenge) {
  const code = challenge ? ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable
    : ZENON_FUNDING_POST_V1_CLIENT_CODES.outcomeUnknown;
  const before = responseMetadata(response, resourceUrl, challenge);
  let stream;
  try {
    if (response !== null && typeof response === 'object' && !IS_PROXY(response)) stream = response.body;
  } catch {}
  if (stream === null) fail(code);
  if (typeof stream !== 'object' || IS_PROXY(stream)) await new NATIVE_PROMISE(() => {});
  try {
    // The native transport returns a body without a Response wrapper. Check
    // the stream itself before reading so a prior consumer cannot hide bytes.
    let fresh = false;
    try {
      const used = response.bodyUsed;
      fresh = (used === undefined || used === false) && !IS_DISTURBED(stream);
    } catch {}
    if (before === null || !fresh) {
      await cancelAndWait(stream);
      fail(code);
    }
    const body = await boundedBody(stream, before.expectedLength);
    // A transport can return mutable Headers. Never combine a status or
    // challenge from one observation with a body framed by another.
    const after = responseMetadata(response, resourceUrl, challenge);
    if (!after || after.status !== before.status || after.expectedLength !== before.expectedLength
        || after.paymentRequired !== before.paymentRequired
        || after.paymentResponse !== before.paymentResponse) fail(code);
    return { ...before, body };
  } finally {
    // EOF or cancellation applies only to the stream we acquired. If the
    // adapter changed it, leave drain unconfirmed and the public deadline
    // in charge. Never read or cancel a replacement stream.
    let sameStream = false;
    try { sameStream = response.body === stream; } catch {}
    if (!sameStream) await new NATIVE_PROMISE(() => {});
  }
}

function nativePromise(value) {
  if (!IS_PROMISE(value) || IS_PROXY(value)
      || OBJECT_GET_PROTOTYPE_OF(value) !== PROMISE_PROTOTYPE) return false;
  // Await reads constructor before it can observe settlement. A throwing
  // getter would look like a completed transport rejection.
  const own = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(value, 'constructor');
  return own === undefined || (OBJECT_HAS_OWN(own, 'value') && own.value === NATIVE_PROMISE);
}

function observe(promise, fulfilled, rejected) {
  return REFLECT_APPLY(PROMISE_THEN, promise, [fulfilled, rejected]);
}

function transportOptions(paymentHeader, signal) {
  const headers = paymentHeader === null
    ? OBJECT_FREEZE({ 'Content-Length': '0' })
    : OBJECT_FREEZE({
      'Content-Length': '0',
      'PAYMENT-SIGNATURE': paymentHeader,
    });
  return OBJECT_FREEZE({
    method: 'POST',
    redirect: 'manual',
    cache: 'no-store',
    credentials: 'omit',
    headers,
    signal,
  });
}

function runAttempt(configuration, paymentHeader, classify) {
  const controller = new NATIVE_ABORT_CONTROLLER();
  const fallbackCode = paymentHeader === null
    ? ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable
    : ZENON_FUNDING_POST_V1_CLIENT_CODES.outcomeUnknown;
  const deadline = MONOTONIC_NOW() + configuration.deadlineMs;
  let transport;
  try {
    transport = REFLECT_APPLY(configuration.fetchImpl, undefined, [
      configuration.resourceUrl,
      transportOptions(paymentHeader, controller.signal),
    ]);
  } catch {}
  if (!nativePromise(transport)) {
    // A synchronous throw may follow dispatch. Without a completion promise
    // neither the throw nor an abort request proves the POST has drained.
    try { controller.abort(); } catch {}
    const publicPromise = NATIVE_PROMISE.reject(new ZenonFundingPostV1ClientError(fallbackCode));
    observe(publicPromise, () => undefined, () => undefined);
    return OBJECT_FREEZE({
      publicPromise,
      drainPromise: new NATIVE_PROMISE(() => {}),
      isDrained: () => false,
    });
  }

  let drained = false;
  const operation = (async () => {
    let response;
    try { response = await transport; }
    catch {
      try { controller.abort(); } catch {}
      throw new ZenonFundingPostV1ClientError(fallbackCode);
    }
    try { return await classify(response); }
    catch (error) {
      try { controller.abort(); } catch {}
      if (
        INTERNAL_FAILURES.has(error)
        && Object.values(ZENON_FUNDING_POST_V1_CLIENT_CODES).includes(error.code)
      ) throw new ZenonFundingPostV1ClientError(error.code);
      throw new ZenonFundingPostV1ClientError(fallbackCode);
    }
  })();
  observe(operation, () => undefined, () => undefined);
  const drainPromise = observe(operation, () => {
    drained = true;
  }, () => {
    drained = true;
  });
  let timer;
  function deadlineError() {
    try { controller.abort(); } catch {}
    return new ZenonFundingPostV1ClientError(fallbackCode);
  }
  const timeout = new NATIVE_PROMISE((_, reject) => {
    function expire() {
      timer = undefined;
      reject(deadlineError());
    }
    const remaining = deadline - MONOTONIC_NOW();
    if (remaining > 0) timer = NATIVE_SET_TIMEOUT(expire, Math.ceil(remaining));
    else expire();
  });
  observe(timeout, () => undefined, () => undefined);
  const publicPromise = NATIVE_PROMISE.race([operation, timeout]).finally(() => {
    if (timer === undefined) return;
    NATIVE_CLEAR_TIMEOUT(timer);
    // Promise reactions can finish a body before an overdue timer runs.
    // Apply the same deadline to successful and rejected classifications.
    // The operation still owns drain independently of the public result.
    if (MONOTONIC_NOW() >= deadline) throw deadlineError();
  });
  observe(publicPromise, () => undefined, () => undefined);
  return OBJECT_FREEZE({ publicPromise, drainPromise, isDrained: () => drained });
}

async function classifyChallengeResponse(response, resourceUrl) {
  const { body, paymentRequired: header } = await readResponse(response, resourceUrl, true);
  if (!body.equals(CHALLENGE_BODY)) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable);
  const paymentRequired = parseCanonicalHeader(
    header,
    validatePaymentRequired,
    ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable,
  );
  if (
    paymentRequired.resource.url !== resourceUrl
    || !ARRAY_IS_ARRAY(paymentRequired.accepts)
    || paymentRequired.accepts.length !== 1
  ) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable);
  try { validateActiveUpfrontRequirement(paymentRequired.accepts[0]); }
  catch { fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable); }
  if (paymentRequired.accepts[0].network !== EXPERIMENTAL_LIVE_NETWORK) {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable);
  }
  let retained;
  try { retained = structuredClone(paymentRequired); }
  catch { fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.challengeUnavailable); }
  return exactRecord([
    ['status', 'PAYMENT_REQUIRED'],
    ['resourceUrl', resourceUrl],
    ['paymentRequiredHeader', header],
    ['paymentRequired', deepFreezeJson(retained)],
  ]);
}

// A provider adds the official receipt to BOUND once the payment is settled.
// It has to describe this payment. BOUND stays the only conclusion drawn here.
function receiptMatches(encoded, { payment, requirement }) {
  if (encoded === undefined) return true;
  try {
    const receipt = decodeB64Json(encoded, { maxEncodedBytes: MAX_X402_HEADER_ENCODED_BYTES });
    const { hash, address } = payment.payload.transaction;
    return receipt.success === true && receipt.transaction === hash
      && receipt.network === requirement.network
      && (receipt.payer === undefined || receipt.payer === address);
  } catch { return false; }
}

async function classifyPaymentResponse(response, resourceUrl, ambiguityWasLatched, submitted) {
  const { status, body, paymentResponse } = await readResponse(response, resourceUrl, false);
  if (status === 202 && body.equals(BOUND_BODY) && receiptMatches(paymentResponse, submitted)) {
    return exactRecord([['status', 'BOUND']]);
  }
  if (!ambiguityWasLatched && status === 400 && body.equals(REJECTED_BODY)) {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.paymentRejected);
  }
  if (!ambiguityWasLatched && status === 409 && body.equals(CONFLICT_BODY)) {
    fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.paymentConflict);
  }
  fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.outcomeUnknown);
}

/**
 * Creates a default-off client for one fixed Zenon funding POST-v1 resource.
 * The caller owns signing and durable custody of the returned challenge and
 * authorized payment-header bytes. This client owns no wallet, signer, store,
 * publication, observation, grant, or service authority.
 */
export function createServiceCreditZenonFundingPostV1Client(options) {
  const configuration = captureConfiguration(options);
  let active = null;
  let retainedChallengeHeader = null;
  let retainedPaymentHeader = null;
  let ambiguityLatched = false;

  function assertIdle() {
    if (active !== null) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.operationInFlight);
  }

  function retainUntilDrain(attempt) {
    active = attempt;
    // Drain may precede classification, or follow a public timeout. A new
    // submission must see the previous outcome and an idle transport.
    let classified = false;
    function releaseIfComplete() {
      if (classified && attempt.isDrained() && active === attempt) active = null;
    }
    observe(attempt.drainPromise, releaseIfComplete, releaseIfComplete);
    return observe(attempt.publicPromise, value => {
      classified = true;
      releaseIfComplete();
      return value;
    }, error => {
      if (error?.code === ZENON_FUNDING_POST_V1_CLIENT_CODES.outcomeUnknown) {
        ambiguityLatched = true;
      }
      classified = true;
      releaseIfComplete();
      throw error;
    });
  }

  function requestChallenge() {
    if (arguments.length !== 0) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
    assertIdle();
    if (retainedPaymentHeader !== null) {
      fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.paymentConflict);
    }
    // runAttempt invokes the supplied transport synchronously.
    active = OBJECT_FREEZE({ phase: 'CHALLENGE' });
    const attempt = runAttempt(configuration, null, response => (
      classifyChallengeResponse(response, configuration.resourceUrl)
    ));
    return retainUntilDrain(attempt);
  }

  function captureOriginal(input) {
    const captured = captureSubmission(input, configuration.resourceUrl);
    if (retainedChallengeHeader === null) {
      retainedChallengeHeader = captured.challengeHeader;
      retainedPaymentHeader = captured.paymentHeader;
    } else if (
      retainedChallengeHeader !== captured.challengeHeader
      || retainedPaymentHeader !== captured.paymentHeader
    ) {
      fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.paymentConflict);
    }
    return captured;
  }

  async function submitAuthorizedPayment(input) {
    if (arguments.length !== 1) fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
    assertIdle();
    const preflightToken = OBJECT_FREEZE({ phase: 'PREFLIGHT' });
    active = preflightToken;
    let captured;
    try { captured = captureOriginal(input); }
    catch (error) {
      if (active === preflightToken) active = null;
      throw error;
    }
    try {
      await preflightZenonPayment(
        captured.payment,
        captured.requirement,
        captured.paymentRequired,
      );
    } catch {
      if (active === preflightToken) active = null;
      fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.invalidInput);
    }
    if (active !== preflightToken) {
      fail(ZENON_FUNDING_POST_V1_CLIENT_CODES.operationInFlight);
    }
    // Keep the reservation through the synchronous transport callback.
    const ambiguityBeforeAttempt = ambiguityLatched;
    const attempt = runAttempt(
      configuration,
      retainedPaymentHeader,
      response => classifyPaymentResponse(
        response,
        configuration.resourceUrl,
        ambiguityBeforeAttempt,
        captured,
      ),
    );
    return retainUntilDrain(attempt);
  }

  return OBJECT_FREEZE({ requestChallenge, submitAuthorizedPayment });
}
