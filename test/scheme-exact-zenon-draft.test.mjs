// Checks the example in docs/SCHEME_EXACT_ZENON.md twice: with the rules of that
// page, written here from scratch, and with the facilitator's own offline checks.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ExactZenonFacilitatorScheme } from '../src/x402-exact-zenon-facilitator-scheme.js';
import { ExactZenonClient, preflightZenonPayment } from '../src/zenon-payment.js';

const page = readFileSync(new URL('../docs/SCHEME_EXACT_ZENON.md', import.meta.url), 'utf8');
const [requirements, payment, kind, receipt, pending] = [...page.matchAll(/```json\n([\s\S]*?)```/g)].map(([, text]) => JSON.parse(text));
const { x402Version, resource, accepted, payload: { salt, intentDigest, transaction: block } } = payment;

const sha3 = (...parts) => createHash('sha3-256').update(Buffer.concat(parts)).digest();
const hex = text => Buffer.from(text, 'hex'), base64 = text => Buffer.from(text, 'base64');
const integer = (value, bytes = 8) => hex(BigInt(value).toString(16).padStart(2 * bytes, '0'));

/** RFC 8785 for the values that a payment contains. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(name => `${JSON.stringify(name)}:${canonical(value[name])}`).join(',')}}`;
}

/** The bytes in a Bech32 text, without its last six characters, the checksum. */
function bech32(prefix, text) {
  assert.equal(text.startsWith(`${prefix}1`), true);
  let bits = '';
  for (const character of text.slice(prefix.length + 1, -6)) {
    bits += 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.indexOf(character).toString(2).padStart(5, '0');
  }
  return Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)));
}

test('the example of the draft follows the rules of the draft', () => {
  assert.deepEqual(accepted, requirements);
  const { scheme, network, extra } = requirements;
  assert.deepEqual(kind, { x402Version, scheme, network, extra });
  assert.deepEqual(new ExactZenonFacilitatorScheme({ chainProfile: extra.zenonChain }).getExtra(), extra);
  assert.deepEqual(receipt, { success: true, payer: block.address, transaction: block.hash, network });
  assert.deepEqual(pending, { success: false, errorReason: 'settlement_pending', transaction: block.hash, network });
  assert.deepEqual([x402Version, block.version, block.blockType, block.fromBlockHash], [2, 1, 2, '0'.repeat(64)]);
  assert.equal(String(block.chainIdentifier), accepted.extra.zenonChain.chainIdentifier);
  assert.deepEqual([block.toAddress, block.tokenStandard, block.amount], [accepted.payTo, accepted.asset, accepted.amount]);

  const digest = createHash('sha256').update(canonical({ x402Version, resource, accepted, salt })).digest();
  assert.equal(intentDigest, digest.toString('hex'));
  assert.deepEqual(base64(block.data), digest);

  const address = bech32('z', block.address), publicKey = base64(block.publicKey);
  assert.deepEqual(address, Buffer.concat([Buffer.alloc(1), sha3(publicKey).subarray(0, 19)]));
  const hash = sha3(
    integer(block.version), integer(block.chainIdentifier), integer(block.blockType), hex(block.previousHash), integer(block.height),
    hex(block.momentumAcknowledged.hash), integer(block.momentumAcknowledged.height),
    address, bech32('z', block.toAddress), integer(block.amount, 32), bech32('zts', block.tokenStandard), hex(block.fromBlockHash),
    sha3(), sha3(base64(block.data)), integer(block.fusedPlasma), integer(block.difficulty), hex(block.nonce),
  );
  assert.equal(block.hash, hash.toString('hex'));
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.toString('base64url') }, format: 'jwk' });
  assert.equal(verify(null, hash, key, base64(block.signature)), true);

  const work = sha3(hex(block.nonce), sha3(address, hex(block.previousHash))).readBigUInt64LE();
  assert.equal(work >= 2n ** 64n - 2n ** 64n / BigInt(block.difficulty), true);
});

test('the facilitator accepts the example, but not with another resource or without its salt', async () => {
  const challenge = { x402Version, resource, accepts: [requirements] };
  const { payer, transactionHash } = await preflightZenonPayment(payment, requirements, challenge);
  assert.deepEqual([payer, transactionHash], [block.address, block.hash]);
  const other = { ...resource, url: 'https://api.example.com/news' };
  await assert.rejects(
    preflightZenonPayment({ ...payment, resource: other }, requirements, { ...challenge, resource: other }), { code: 'intent_mismatch' },
  );
  // Only the names of MCP tools and addresses with TLS come as far as the signature.
  for (const [url, code] of [['http://api.example.com/weather', 'live_resource_requires_https'], ['mcp://tool/weather', 'intent_mismatch']]) {
    const renamed = { ...resource, url };
    await assert.rejects(preflightZenonPayment({ ...payment, resource: renamed }, requirements, { ...challenge, resource: renamed }), { code });
  }
  const copied = { ...payment, payload: { intentDigest, transaction: block } };
  await assert.rejects(preflightZenonPayment(copied, requirements, challenge), { code: 'intent_mismatch' });
  const malformed = { ...payment, payload: { ...payment.payload, salt: salt.toUpperCase() } };
  await assert.rejects(preflightZenonPayment(malformed, requirements, challenge), { code: 'malformed_payment' });
});

test('neither the buyer nor the facilitator ignores a field that this method does not have', async () => {
  const shared = { ...requirements, extra: { ...requirements.extra, splits: [{ payTo: accepted.payTo, amount: '1' }] } };
  const challenge = { x402Version, resource, accepts: [shared] };
  // This wallet has no words and no node. It has to refuse the offer before it needs them.
  const wallet = new ExactZenonClient({ environment: { ZENON_LIVE_ACK: 'I_UNDERSTAND_TESTNET_ONLY' }, mnemonic: 'none' });
  const refuses = code => error => error.code === code && /extra contains an unexpected field/.test(error.cause.message);
  await assert.rejects(preflightZenonPayment({ ...payment, accepted: shared }, shared, challenge), refuses('malformed_payment'));
  await assert.rejects(wallet.createPaymentPayload(challenge, shared), refuses('malformed_requirements'));
});
