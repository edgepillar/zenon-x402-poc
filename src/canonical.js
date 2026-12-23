import crypto from 'node:crypto';

const { isArray } = Array;
const { keys } = Object;
const { apply } = Reflect;
const { stringify } = JSON;
const sort = Array.prototype.sort;

/** Deterministic JSON for objects composed of JSON-safe values. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return stringify(value);
  if (isArray(value)) {
    let output = '[';
    const length = value.length;
    for (let index = 0; index < length; index += 1) {
      if (index > 0) output += ',';
      output += canonicalJson(value[index]) ?? '';
    }
    return output + ']';
  }
  const names = keys(value);
  apply(sort, names, []);
  let output = '{';
  for (let index = 0; index < names.length; index += 1) {
    if (index > 0) output += ',';
    const name = names[index];
    output += `${stringify(name)}:${canonicalJson(value[name])}`;
  }
  return output + '}';
}

export function sha256Hex(value) {
  const input = typeof value === 'string' ? value : canonicalJson(value);
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Bind a payment to both its exact requirements and the resource being bought.
 * The 32-byte digest can fit in a Zenon account block's data field.
 *
 * Everybody can read that block and the offer. Only the buyer knows the salt, so nobody
 * else can rebuild the payment and collect the goods.
 */
export function paymentIntentDigest(paymentRequired, accepted, salt) {
  return sha256Hex({
    x402Version: paymentRequired.x402Version,
    resource: paymentRequired.resource,
    accepted,
    ...(salt === undefined ? {} : { salt }),
  });
}
