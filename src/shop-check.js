import { randomBytes } from 'node:crypto';

import { COINS } from './amounts.js';
import { paymentIntentDigest } from './canonical.js';
import { readCreditOffer } from './credit-offer.js';
import { explainFailure } from './explain-failure.js';
import { assertOfferFor, isSentOn, refuseSentOn } from './offered-address.js';
import { PaymentIdentifier } from './payment-identifier.js';
import { plainText } from './plain-text.js';
import { discard } from './watched-reply.js';
import { readOffer, readReceipt } from './x402-headers.js';
import { encodeB64Json, validateActiveUpfrontRequirement } from './x402-wire.js';
import { computeBlockHash } from './zenon-payment.js';
import { PUBLIC_TESTNET_EPOCHS } from './zenon/operator-trusted-testnet-profile.js';

const WAIT_MS = 90_000; // A facilitator waits up to a minute for its node.
const MAX_HEADER = 8_190; // The specification of x402 names this limit of common clients in Python.
const MAX_PAGES = 50; // Of the list of tools. Some servers never end it.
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

/** Something that keeps a buyer from paying, in a sentence for the seller. */
class Problem extends Error {}

/** The shop wants a credit here, and sells it at another address. */
class CreditNeeded extends Error {
  constructor(credits) {
    super(`This address needs a credit, and so does ${credits}, where the shop sells them`);
    this.credits = credits;
  }
}

/** Any key will do. Nobody gets a credit for it. */
const KEY = 'A'.repeat(43);

/** What a shop says in its own words, if it is short. A page for people is not. */
async function wordsOf(reply) {
  const text = /json|text\/plain/.test(reply.headers.get('Content-Type')) ? (await reply.text()).trim() : '';
  return text === '' || text.length > 300 ? '' : `: ${text}`;
}

/** Something that is sold at an address of its own. `ask` gives its offer or the answer to a payment. */
function openAddress(address, { method, fetch }) {
  let size = 0;
  const ask = async headers => {
    const reply = await fetch(address, { method, headers, signal: AbortSignal.timeout(WAIT_MS) });
    if (isSentOn(address, reply)) refuseSentOn(address, reply);
    return reply;
  };
  return {
    /** What keeps only some buyers away. */
    get limit() {
      return size > MAX_HEADER ? `Some buyers cannot read this offer. Its header has ${size} bytes, and common programs in Python take ${MAX_HEADER}. Shorten the examples of its extensions` : undefined;
    },
    async readOffer() {
      const reply = await ask(), { status, headers } = reply;
      if (reply.ok) throw new Problem('The shop gives this away without a payment');
      if (status === 404 || status === 405) throw new Problem(`The shop does not know this address, or not with ${method} (${status})`);
      if (status >= 500) throw new Problem(`The shop fails with the status ${status}${await wordsOf(reply)}. Its log says why. Perhaps its facilitator does not run`);
      const credits = readCreditOffer(reply);
      if (credits !== null) throw new CreditNeeded(credits);
      if (status !== 402) throw new Problem(`The shop answers with the status ${status} and does not ask for a payment${await wordsOf(reply)}`);
      if (!headers.has('PAYMENT-REQUIRED')) throw new Problem('The shop asks for a payment without the header PAYMENT-REQUIRED. Perhaps a proxy in front of it removes that');
      size = headers.get('PAYMENT-REQUIRED').length;
      return readOffer(reply);
    },
    assertOwn: ({ resource }) => assertOfferFor(address, resource),
    async pay(payment) {
      const reply = await ask({ 'PAYMENT-SIGNATURE': encodeB64Json(payment) });
      let error;
      try { ({ error } = readOffer(reply)); } catch { /* The receipt can have the reason too. */ }
      const { errorReason: reason = error, errorMessage: message } = readReceipt(reply) ?? {};
      return { isDelivered: reply.ok, hasFailed: reply.status >= 500 ? `the status ${reply.status}` : null, reason, message };
    },
  };
}

/** A tool of an MCP server far away. This speaks only as much of the protocol as it needs. */
function openTool(address, { tool, input, fetch }) {
  const VERSION = '2025-06-18', own = `${address.replace(/\/$/, '')}/${tool}`;
  let id = 0, session;
  async function send(method, params) {
    const isNotice = method.startsWith('notifications/'), message = { jsonrpc: '2.0', ...isNotice ? {} : { id: id += 1 }, method, params };
    const reply = await fetch(address, {
      method: 'POST', body: JSON.stringify(message), signal: AbortSignal.timeout(WAIT_MS),
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        ...session === undefined ? {} : { 'Mcp-Session-Id': session }, ...method === 'initialize' ? {} : { 'MCP-Protocol-Version': VERSION },
      },
    });
    if (isSentOn(address, reply)) refuseSentOn(address, reply);
    session ??= reply.headers.get('Mcp-Session-Id') ?? undefined;
    if (!reply.ok) throw new Problem(`This is no address of an MCP server, or it fails. It answers with the status ${reply.status}${await wordsOf(reply)}`);
    if (isNotice) return discard(reply);
    // The answer is the last message of a stream, or the whole content.
    const text = await reply.text(), isStream = /event-stream/.test(reply.headers.get('Content-Type'));
    const answers = (isStream ? text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5)) : [text]).flatMap(content => {
      try { return [JSON.parse(content)]; } catch { return []; }
    });
    const answer = answers.find(message => message?.id === id);
    if (answer?.result === undefined) throw new Problem(`The MCP server gives no result${answer?.error === undefined ? '' : `: ${answer.error.message}`}`);
    return answer.result;
  }
  /** The names of all tools. A server with many of them gives the list in pages. */
  async function listTools() {
    const names = new Set();
    for (let page = 0, cursor; page < MAX_PAGES; page += 1) {
      const { tools, nextCursor } = await send('tools/list', cursor === undefined ? undefined : { cursor });
      for (const { name } of tools) names.add(name);
      if (nextCursor == null || names.has(tool)) break;
      cursor = nextCursor;
    }
    return names;
  }
  const call = _meta => send('tools/call', { name: tool, arguments: input, ..._meta === undefined ? {} : { _meta } });
  /** The offer in a result. Some servers have it only as text. */
  function offerIn({ structuredContent, content }) {
    try {
      const offer = structuredContent ?? JSON.parse(content[0].text);
      return Array.isArray(offer.accepts) ? offer : null;
    } catch { return null; }
  }
  return {
    async readOffer() {
      await send('initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'check-shop', version: '1.0.0' } });
      await send('notifications/initialized');
      const names = await listTools();
      if (!names.has(tool)) throw new Problem(`The server has no tool "${tool}". It has: ${[...names].join(', ')}`);
      const result = await call(), offer = offerIn(result);
      if (offer !== null) return offer;
      if (result.isError !== true) throw new Problem('The server gives this tool away without a payment');
      throw new Problem(`The tool fails and does not ask for a payment. If it needs arguments, give them as JSON: ${result.content?.[0]?.text ?? ''}`);
    },
    assertOwn({ resource }) {
      if (resource?.url !== own) throw new Problem(`The offer is for ${resource?.url}. Agents pay only if it names this server and its tool: ${own}`);
    },
    async pay(payment) {
      const result = await call({ 'x402/payment': payment }), { errorReason, errorMessage: message } = result._meta?.['x402/payment-response'] ?? {};
      const reason = errorReason ?? offerIn(result)?.error?.replace(/^Payment (?:settlement|verification) failed: /, '');
      return { isDelivered: result.isError !== true, hasFailed: null, reason, message };
    },
  };
}

/** What the answer to such a payment says about the shop: a `problem`, or whether the shop `answers`. */
function readRefusal({ isDelivered, hasFailed, reason, message = '' }) {
  if (isDelivered) return { problem: 'The shop has delivered for a payment that is worth nothing. It does not check its payments' };
  if (hasFailed !== null) return { problem: `With a payment, the shop fails with ${hasFailed}. Its log says why` };
  if (REFUSED.includes(reason) || UNKNOWN.includes(reason)) return { answers: REFUSED.includes(reason) };
  const words = `${reason ?? 'It does not say why'} ${message}`.trim();
  // Without an answer of its facilitator, a shop gives an error text of its own language in place of a name.
  if (/^(?!unexpected_)[a-z\d]+(_[a-z\d]+)+$/.test(reason)) return { problem: `The shop refuses every payment: ${words}` };
  return { problem: `The shop cannot check a payment. ${explainFailure({ code: message }) ?? `Look at its log and at the one of its facilitator: ${words}`}` };
}

/**
 * Looks at a shop as a buyer does, without a wallet and without coins. It also sends one payment that can never succeed, to see whether
 * the facilitator of the shop and its Zenon node answer. The shop can be in any language.
 *
 * With the name of a `tool`, the address is the one of an MCP server, and `input` has the arguments for the tool.
 *
 * `offers` are the ones for a token of Zenon, `isPublic` says whether they are on the public testnet of today, and
 * `problems` has a sentence for everything that keeps a buyer from paying. `answers` is true if the shop has asked its node
 * about the payment. Without a problem, it is false if the shop does not tell.
 *
 * If the address needs a credit, `credits` is where the shop sells them, and all the rest is about that address.
 */
export async function checkShop(address, { method = 'GET', tool, input = {}, fetch = globalThis.fetch } = {}) {
  const result = { offers: [], isPublic: false, answers: false, problems: [] };
  const note = problem => { result.problems.push(plainText(problem)); return result; };
  const say = error => note(error instanceof Problem ? error.message : explainFailure(error) ?? error.message);
  if (new URL(address).protocol !== 'https:') return note('Buyers pay only at an address that starts with https');
  const shop = tool === undefined ? openAddress(address, { method, fetch }) : openTool(address, { tool, input, fetch });
  let offer;
  try { offer = await shop.readOffer(); } catch (error) {
    if (!(error instanceof CreditNeeded) || new URL(address).searchParams.get('key') === KEY) return say(error);
    const { credits } = error, place = new URL(credits);
    place.searchParams.set('key', KEY);
    return { ...await checkShop(place.href, { method: 'POST', fetch }), credits };
  }

  result.offers = offer.accepts.filter(({ network }) => network.startsWith('zenon:'));
  if (result.offers.length === 0) return note('The shop does not take ZNN or another token of Zenon here');
  try { shop.assertOwn(offer); } catch (error) { note(error.message); }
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
    const { problem, answers = false } = readRefusal(await shop.pay(await PaymentIdentifier.enrichPaymentPayload(emptyPayment(offer, accepted, sdk), offer)));
    result.answers = answers;
    for (const found of [problem, shop.limit]) if (found !== undefined) note(found);
    return result;
  } catch (error) { return error.name === 'TimeoutError' ? note('With a payment, the shop does not answer. Look at the log of its facilitator') : say(error); }
}
