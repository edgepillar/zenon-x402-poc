import { randomBytes } from 'node:crypto';

import { COINS } from './amounts.js';
import { paymentIntentDigest } from './canonical.js';
import { explainFailure } from './explain-failure.js';
import { assertOfferFor, isSentOn, refuseSentOn } from './offered-address.js';
import { PaymentIdentifier } from './payment-identifier.js';
import { plainText } from './plain-text.js';
import { readOffer, readReceipt } from './x402-headers.js';
import { encodeB64Json, validateActiveUpfrontRequirement } from './x402-wire.js';
import { computeBlockHash } from './zenon-payment.js';
import { PUBLIC_TESTNET_EPOCHS } from './zenon/operator-trusted-testnet-profile.js';

const WAIT_MS = 90_000; // A facilitator waits up to a minute for its node.
const EMPTY = '0'.repeat(64);
/** A facilitator says one of these only after it has asked its node about the account. */
const REFUSED = ['insufficient_funds', 'invalid_exact_zenon_plasma', 'invalid_exact_zenon_chain_state'];
/** The server of `npm run server` says these also when its node is away. */
const UNKNOWN = ['payment_settlement_failed', 'payment_reconciliation_required'];

const isCurrent = ({ genesisMomentumHash }) => PUBLIC_TESTNET_EPOCHS.at(-1).chainProfile.genesisMomentumHash === genesisMomentumHash;
const isPast = chain => !isCurrent(chain) && PUBLIC_TESTNET_EPOCHS.some(({ chainProfile }) => chainProfile.genesisMomentumHash === chain.genesisMomentumHash);

function parse(type, text) {
  try {
    const value = type.parse(text);
    return value.toString() === text ? value : null;
  } catch { return null; }
}

/** What keeps a buyer from paying this offer. */
function problemsOf({ amount, asset, payTo, extra }, sdk) {
  const problems = [], chain = extra?.zenonChain, recipient = parse(sdk.Address, payTo);
  if (!/^[1-9]\d*$/.test(amount)) problems.push(`The price "${amount}" is no whole number of the smallest units. For example, 0.001 ZNN are "100000"`);
  if (parse(sdk.TokenStandard, asset) === null) problems.push(`"${asset}" is no token. ZNN is ${COINS.ZNN}`);
  if (recipient === null || recipient.getBytes()[0] !== sdk.Address.userByte || payTo === sdk.EMPTY_ADDRESS.toString()) {
    problems.push(`The money would go to "${payTo}", which is no address of a wallet. Perhaps one character is wrong`);
  }
  if (typeof chain?.genesisMomentumHash !== 'string') problems.push('The offer does not name its network. The shop gets that from its facilitator when it starts');
  else if (isPast(chain)) {
    problems.push('The offer is for a public testnet that no longer exists. Give the facilitator the new settings, and then start it and the shop again');
  }
  return problems.map(plainText);
}

/**
 * A payment that can never succeed: the first block of a new account, which has neither coins nor Plasma. A facilitator can
 * only find that out from its node. Nobody keeps the key.
 */
function emptyPayment({ resource, x402Version }, accepted, sdk) {
  const key = sdk.KeyPair.fromPrivateKey(randomBytes(32)), salt = randomBytes(32).toString('hex');
  const intentDigest = paymentIntentDigest({ x402Version, resource }, accepted, salt), { chainIdentifier, genesisMomentumHash } = accepted.extra.zenonChain;
  const block = sdk.AccountBlockTemplate.send(sdk.Address.parse(accepted.payTo), sdk.TokenStandard.parse(accepted.asset), BigInt(accepted.amount));
  Object.assign(block, {
    chainIdentifier: Number(chainIdentifier), height: 1, previousHash: sdk.EMPTY_HASH, address: key.getAddress(), publicKey: key.getPublicKey(),
    // Every network has this momentum, so nobody has to ask for a newer one.
    momentumAcknowledged: new sdk.HashHeight(sdk.Hash.parse(genesisMomentumHash), 1), data: Buffer.from(intentDigest, 'hex'),
    fusedPlasma: 0, difficulty: 0, nonce: '0'.repeat(16),
  });
  block.hash = computeBlockHash(block, sdk);
  block.signature = key.sign(block.hash.getBytes());
  return { x402Version, resource, accepted, payload: { salt, intentDigest, transaction: block.toJson() } };
}

/** What a shop says in its own words, if it is short. A page for people is not. */
async function wordsOf(reply) {
  const text = /json|text\/plain/.test(reply.headers.get('Content-Type')) ? (await reply.text()).trim() : '';
  return text === '' || text.length > 300 ? '' : `: ${plainText(text)}`;
}

/** What the reply to such a payment says about the shop: a `problem`, or whether the shop `answers`. */
function readRefusal(reply) {
  if (reply.ok) return { problem: 'The shop has delivered for a payment that is worth nothing. It does not check its payments' };
  if (reply.status >= 500) return { problem: `With a payment, the shop fails with the status ${reply.status}. Its log says why` };
  let error;
  try { ({ error } = readOffer(reply)); } catch { /* The receipt can have the reason too. */ }
  const { errorReason: reason = error, errorMessage = '' } = readReceipt(reply) ?? {};
  if (REFUSED.includes(reason) || UNKNOWN.includes(reason)) return { answers: REFUSED.includes(reason) };
  const words = plainText(`${reason ?? 'It does not say why'} ${errorMessage}`).trim();
  // Without an answer of its facilitator, a shop gives an error text of its own language in place of a name.
  if (/^(?!unexpected_)[a-z\d]+(_[a-z\d]+)+$/.test(reason)) return { problem: `The shop refuses every payment: ${words}` };
  return { problem: `The shop cannot check a payment. ${explainFailure({ code: errorMessage }) ?? `Look at its log and at the one of its facilitator: ${words}`}` };
}

/**
 * Looks at a shop as a buyer does, without a wallet and without coins. It also sends one payment that can never succeed, to see whether
 * the facilitator of the shop and its Zenon node answer. The shop can be in any language.
 *
 * `offers` are the ones for a token of Zenon, `isPublic` says whether they are on the public testnet of today, and
 * `problems` has a sentence for everything that keeps a buyer from paying. `answers` is true if the shop has asked its node
 * about the payment. Without a problem, it is false if the shop does not tell.
 */
export async function checkShop(address, { method = 'GET', fetch = globalThis.fetch } = {}) {
  const result = { offers: [], isPublic: false, answers: false, problems: [] }, note = problem => { result.problems.push(problem); return result; };
  const ask = headers => fetch(address, { method, headers, signal: AbortSignal.timeout(WAIT_MS) });
  let reply, offer;
  if (new URL(address).protocol !== 'https:') return note('Buyers pay only at an address that starts with https');
  try {
    reply = await ask();
    if (isSentOn(address, reply)) refuseSentOn(address, reply);
    const { status, headers } = reply;
    if (reply.ok) return note('The shop gives this away without a payment');
    if (status === 404 || status === 405) return note(`The shop does not know this address, or not with ${method} (${status})`);
    if (status >= 500) return note(`The shop fails with the status ${status}. Its log says why. Perhaps its facilitator does not run`);
    if (status !== 402) return note(`The shop answers with the status ${status} and does not ask for a payment${await wordsOf(reply)}`);
    if (!headers.has('PAYMENT-REQUIRED')) return note('The shop asks for a payment without the header PAYMENT-REQUIRED. Perhaps a proxy in front of it removes that');
    offer = readOffer(reply);
  } catch (error) { return note(explainFailure(error) ?? plainText(error.message)); }

  result.offers = offer.accepts.filter(({ network }) => network.startsWith('zenon:'));
  if (result.offers.length === 0) return note('The shop does not take ZNN or another token of Zenon here');
  try { assertOfferFor(reply.url, offer.resource); } catch (error) { note(plainText(error.message)); }
  const sdk = await import('znn-typescript-sdk');
  for (const accepted of result.offers) {
    const problems = problemsOf(accepted, sdk);
    if (problems.length === 0) try { validateActiveUpfrontRequirement(accepted); } catch (error) { problems.push(`No buyer can pay this offer: ${plainText(error.message)}`); }
    result.problems.push(...problems);
  }
  if (result.problems.length > 0) return result;
  const [accepted] = result.offers;
  result.isPublic = isCurrent(accepted.extra.zenonChain);
  try {
    const payment = await PaymentIdentifier.enrichPaymentPayload(emptyPayment(offer, accepted, sdk), offer);
    const { problem, answers = false } = readRefusal(await ask({ 'PAYMENT-SIGNATURE': encodeB64Json(payment) }));
    result.answers = answers;
    return problem === undefined ? result : note(problem);
  } catch (error) { return note(error.name === 'TimeoutError' ? 'With a payment, the shop does not answer. Look at the log of its facilitator' : explainFailure(error) ?? plainText(error.message)); }
}
