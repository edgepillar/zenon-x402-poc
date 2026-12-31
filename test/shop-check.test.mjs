// A seller checks a shop without coins. Each shop here answers in its own way. The facilitator and its node are real programs of
// this repository, the node with a synthetic network. The tests of the pages check the shops of the official packages.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { checkShop } from '../src/shop-check.js';
import { creditNeeded } from '../src/x402-credits.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { PUBLIC_TESTNET_EPOCHS } from '../src/zenon/operator-trusted-testnet-profile.js';
import { accepted, offerFor, openShop } from '../test-support/in-process-shop.mjs';

const ADDRESS = 'https://shop.example/report';
const reply = (status, headers = {}, url = ADDRESS, body = null) => Object.defineProperty(new Response(body, { status, headers }), 'url', { value: url });
/** A shop with this offer. It answers a payment with `settle`. */
const shopWith = (offer, settle = () => assert.fail('a payment came for an offer that nobody can pay')) => async (address, { method, headers }) => {
  assert.deepEqual([address, method], [ADDRESS, 'GET']);
  const paid = headers?.['PAYMENT-SIGNATURE'], header = { 'PAYMENT-REQUIRED': encodeB64Json(offer) };
  return paid === undefined ? reply(402, header) : settle(decodeB64Json(paid), header);
};
const check = async (...values) => (await checkShop(ADDRESS, { fetch: shopWith(...values) })).problems;
const withOffer = change => ({ ...offerFor('report'), accepts: [{ ...accepted, ...change }] });
const receipt = fields => ({ 'PAYMENT-RESPONSE': encodeB64Json({ success: false, network: accepted.network, transaction: '', ...fields }) });

test('a good shop has no problem, and the check leaves nothing behind', { timeout: 120_000 }, async t => {
  const shop = await openShop(t), payments = [];
  const settle = async (payment, header) => {
    payments.push(payment);
    return reply(402, { ...header, ...receipt(await shop.settle(payment)) });
  };
  assert.deepEqual(await checkShop(ADDRESS, { fetch: shopWith(offerFor('report'), settle) }), { offers: [accepted], isPublic: true, answers: true, problems: [] });
  // Another account each time, so nobody can keep one of them out. The network and the folder of the facilitator never see it.
  assert.deepEqual(await check(offerFor('report'), settle), []);
  assert.equal(new Set(payments.map(({ payload }) => payload.transaction.address)).size, 2);
  assert.deepEqual([shop.node.published.length, existsSync(shop.folder) ? readdirSync(shop.folder) : []], [0, []]);
});

test('the seller hears why nobody could pay', async () => {
  const [past] = PUBLIC_TESTNET_EPOCHS, { zenonChain, ...unnamed } = accepted.extra;
  for (const [change, problem] of [
    [{ amount: '0.001' }, /^The price "0\.001" is no whole number of the smallest units\. For example, 0\.001 ZNN are "100000"$/],
    [{ amount: '0' }, /^The price "0" is no whole number/],
    [{ asset: 'ZNN' }, /^"ZNN" is no token\. ZNN is zts1znn/],
    [{ asset: accepted.asset.replace(/.$/, 'q') }, /^"zts1znn\w+q" is no token/],
    [{ payTo: accepted.payTo.replace(/.$/, 'q') }, /^The money would go to "z1\w+q", which is no address of a wallet\. Perhaps one character is wrong$/],
    [{ payTo: 'z1qxemdeddedxplasmaxxxxxxxxxxxxxxxxsctrp' }, /which is no address of a wallet/], // A contract.
    [{ maxTimeoutSeconds: 600 }, /^No buyer can pay this offer: maxTimeoutSeconds must be between 1 and 300$/],
    [{ extra: { ...accepted.extra, splits: [] } }, /^No buyer can pay this offer: PaymentRequirements\.extra contains an unexpected field$/],
    [{ extra: unnamed }, /^The offer does not name its network/],
    [{ extra: { ...unnamed, zenonChain: past.chainProfile } }, /^The offer is for a public testnet that no longer exists\./],
  ]) {
    const problems = await check(withOffer(change));
    assert.equal(problems.length, 1, JSON.stringify([change, problems]));
    assert.match(problems[0], problem);
  }
  assert.equal((await check(withOffer({ amount: '1.5', asset: 'ZNN', payTo: 'z1...' }))).length, 3);
  assert.deepEqual(await check(offerFor('news')), ['The offer is for https://shop.example/news, not for https://shop.example/report']);
  assert.deepEqual(await check(withOffer({ network: 'eip155:84532' })), ['The shop does not take ZNN or another token of Zenon here']);
});

test('the seller hears what is wrong with the shop itself', async () => {
  const answers = async (first, address = ADDRESS) => (await checkShop(address, { fetch: first })).problems;
  for (const [first, problem] of [
    [reply(200), /^The shop gives this away without a payment$/],
    [reply(404), /^The shop does not know this address, or not with GET \(404\)$/],
    [reply(500), /^The shop fails with the status 500\. Its log says why/],
    [reply(401), /^The shop answers with the status 401 and does not ask for a payment$/],
    [reply(400, { 'Content-Type': 'application/json' }, ADDRESS, '{"error":"invalid_key"}'), /status 400 and does not ask for a payment: \{"error":"invalid_key"\}$/],
    [reply(403, { 'Content-Type': 'text/html' }, ADDRESS, '<p>A page'), /status 403 and does not ask for a payment$/],
    [reply(402), /^The shop asks for a payment without the header PAYMENT-REQUIRED/],
    [reply(402, { 'PAYMENT-REQUIRED': 'x' }), /^The shop wants a payment, but nobody can read its offer$/],
    [reply(402, {}, 'https://other.example/report'), /^https:\/\/shop\.example sends this request on to https:\/\/other\.example\/report\./],
  ]) assert.match((await answers(async () => first)).join('\n'), problem);
  assert.deepEqual(await answers(() => assert.fail('nobody asks there'), 'http://shop.example/report'), ['Buyers pay only at an address that starts with https']);
  const refused = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED', address: '127.0.0.1', port: 8402 }) });
  assert.deepEqual(await answers(async () => { throw refused; }), ['Nothing answers at 127.0.0.1:8402. Start that program first']);
});

test('the seller hears that an offer is too large for some buyers', async () => {
  const withExamples = length => ({ ...offerFor('report'), extensions: { bazaar: { info: 'x'.repeat(length) } } });
  const refuse = (payment, header) => reply(402, { ...header, ...receipt({ errorReason: 'insufficient_funds' }) });
  assert.deepEqual(await check(withExamples(5_000), refuse), []);
  const [problem, ...others] = await check(withExamples(6_000), refuse);
  assert.match(problem, /^Some buyers cannot read this offer\. Its header has 8\d\d\d bytes, and common programs in Python take 8190\. Shorten the examples of its extensions$/);
  assert.deepEqual(others, []);
});

test('the seller hears what happens with a payment', async () => {
  const offer = offerFor('report');
  for (const [status, fields, problem] of [
    [200, { success: true }, /^The shop has delivered for a payment that is worth nothing\. It does not check its payments$/],
    [500, {}, /^With a payment, the shop fails with the status 500\. Its log says why$/],
    [402, { errorReason: 'insufficient_funds' }, /^$/],
    [402, { errorReason: 'unexpected_settle_error', errorMessage: 'node_health_unavailable' }, /^The shop cannot check a payment\. The Zenon node did not answer as expected/],
    [402, { errorReason: 'unexpected_settle_error', errorMessage: 'asset_not_found' }, /^The shop cannot check a payment\. The network does not know the token of this offer$/],
    [402, { errorReason: '[Errno 61] Connection refused' }, /^The shop cannot check a payment\. Look at its log and at the one of its facilitator: \[Errno 61\] Connection refused$/],
    [402, { errorReason: 'invalid_exact_zenon_resource_mismatch' }, /^The shop refuses every payment: invalid_exact_zenon_resource_mismatch$/],
  ]) assert.match((await check(offer, async (_, header) => reply(status, { ...header, ...receipt(fields) }))).join('\n'), problem);
  // The server of this repository says the same with and without its node.
  for (const [status, errorReason] of [[402, 'payment_settlement_failed'], [409, 'payment_reconciliation_required']]) {
    const { answers, problems } = await checkShop(ADDRESS, { fetch: shopWith(offer, async (_, header) => reply(status, { ...header, ...receipt({ errorReason }) })) });
    assert.deepEqual([answers, problems], [false, []]);
  }
  // A shop can want an identifier for each payment.
  const identified = { ...offer, extensions: { 'payment-identifier': { info: { required: true }, schema: {} } } };
  await check(identified, async ({ extensions }, header) => {
    assert.match(extensions['payment-identifier'].info.id, /^pay_[0-9a-f]{64}$/);
    return reply(402, header);
  });
  // Some servers name the reason only in the next offer, and some not at all.
  assert.deepEqual(await check(offer, async () => reply(402, { 'PAYMENT-REQUIRED': encodeB64Json({ ...offer, error: 'insufficient_funds' }) })), []);
  assert.match((await check(offer, async () => reply(402))).join('\n'), /^The shop cannot check a payment\. .* It does not say why$/);
});

const SERVER = 'https://shop.example/mcp', OWN = `${SERVER}/report`;
/** An MCP server with one tool. `call` gives the result of a call, with or without a payment. */
function toolShop(call, { asStream = false, session, url = SERVER, list = () => ({ tools: [{ name: 'report' }, { name: 'news' }] }) } = {}) {
  const methods = [];
  const fetch = async (address, { method, headers, body }) => {
    const { id, method: name, params } = JSON.parse(body);
    assert.deepEqual([address, method], [SERVER, 'POST']);
    methods.push(name);
    if (session !== undefined && name !== 'initialize') assert.equal(headers['Mcp-Session-Id'], session);
    if (id === undefined) return reply(202, {}, url);
    const results = { initialize: () => ({}), 'tools/list': () => list(params?.cursor), 'tools/call': () => call(params._meta?.['x402/payment'], params) };
    const result = results[name](), text = JSON.stringify({ jsonrpc: '2.0', id, ...result instanceof Error ? { error: { message: result.message } } : { result } });
    const content = asStream ? `event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: ${text}\n\n` : text;
    return reply(200, { 'Content-Type': asStream ? 'text/event-stream' : 'application/json', ...session === undefined ? {} : { 'Mcp-Session-Id': session } }, url, content);
  };
  return { fetch, methods };
}
const toolOffer = { ...offerFor(), resource: { url: OWN } }, refused = (offer, error) => ({ isError: true, structuredContent: { ...offer, error }, content: [] });
const look = async (call, options, tool = 'report') => {
  const { fetch, methods } = toolShop(call, options), { problems } = await checkShop(SERVER, { tool, input: { about: 'Zenon' }, fetch });
  return [problems.join('\n'), methods.length];
};

test('the seller of an MCP tool hears the same', async () => {
  const good = payment => refused(toolOffer, payment === undefined ? 'Payment required' : 'Payment settlement failed: insufficient_funds');
  for (const options of [{}, { asStream: true }, { session: 'a-session' }]) assert.deepEqual(await look(good, options), ['', 5]);
  // The tool gets the arguments, and some servers have the offer only as text.
  const text = (payment, { arguments: input }) => {
    assert.deepEqual(input, { about: 'Zenon' });
    return { isError: true, content: [{ type: 'text', text: JSON.stringify(good(payment).structuredContent) }] };
  };
  assert.deepEqual(await look(text), ['', 5]);

  for (const [call, problem, tool] of [
    [good, /^The server has no tool "weather"\. It has: report, news$/, 'weather'],
    [() => refused({ ...toolOffer, resource: { url: 'mcp://tool/report' } }), /^The offer is for mcp:\/\/tool\/report\. Agents pay only if it names this server and its tool: https:\/\/shop\.example\/mcp\/report$/],
    [() => refused({ ...withOffer({ amount: '0.001' }), resource: { url: OWN } }), /^The price "0\.001" is no whole number/],
    [() => ({ content: [{ type: 'text', text: 'All about Zenon' }] }), /^The server gives this tool away without a payment$/],
    [() => ({ isError: true, content: [{ type: 'text', text: 'about is missing' }] }), /^The tool fails and does not ask for a payment\. If it needs arguments, give them as JSON: about is missing$/],
    [() => new Error('Unknown method'), /^The MCP server gives no result: Unknown method$/],
    [payment => (payment === undefined ? good() : { content: [] }), /^The shop has delivered for a payment that is worth nothing/],
    [payment => refused(toolOffer, payment && 'Payment settlement failed: unexpected_settle_error'), /^The shop cannot check a payment\. Look at its log and at the one of its facilitator: unexpected_settle_error$/],
    [payment => refused(toolOffer, payment && 'No matching payment requirements found'), /^The shop cannot check a payment\. .*: No matching payment requirements found$/],
  ]) assert.match((await look(call, {}, tool))[0], problem);
  // A server with many tools gives them in pages, and one that never ends does not hold the check up.
  const pages = { undefined: { tools: [{ name: 'news' }], nextCursor: 'b' }, b: { tools: [], nextCursor: 'c' }, c: { tools: [{ name: 'report' }] } };
  assert.deepEqual(await look(good, { list: cursor => pages[cursor] }), ['', 7]);
  assert.deepEqual(await look(good, { list: cursor => pages[cursor] }, 'weather'), ['The server has no tool "weather". It has: news, report', 5]);
  assert.match((await look(good, { list: () => ({ tools: [{ name: 'news' }], nextCursor: 'again' }) }))[0], /^The server has no tool "report"\. It has: news$/);
  assert.match((await look(good, { url: 'https://other.example/mcp' }))[0], /^https:\/\/shop\.example sends this request on to https:\/\/other\.example\/mcp\./);
  // The address of a page, or of a server that wants a login.
  for (const [answer, problem] of [
    [reply(405, {}, SERVER), /^This is no address of an MCP server, or it fails\. It answers with the status 405$/], [reply(200, { 'Content-Type': 'text/html' }, SERVER, '<p>A page'), /^The MCP server gives no result$/],
  ]) assert.match((await checkShop(SERVER, { tool: 'report', fetch: async () => answer })).problems.join('\n'), problem);
});

test('a shop that wants a credit is checked where it sells them', async () => {
  const asked = [], needed = creditNeeded('https://shop.example/credits?of=reports'), shopOf = answer => async (input, init) => {
    const { method, url } = new Request(input, init);
    asked.push(`${method} ${url}`);
    return url === ADDRESS ? reply(401, needed.headers) : answer(url);
  };
  const place = `https://shop.example/credits?of=reports&key=${'A'.repeat(43)}`;
  assert.deepEqual(await checkShop(ADDRESS, { fetch: shopOf(url => reply(404, {}, url)) }), {
    offers: [], isPublic: false, answers: false, problems: ['The shop does not know this address, or not with POST (404)'], credits: 'https://shop.example/credits?of=reports',
  });
  assert.deepEqual(asked, [`GET ${ADDRESS}`, `POST ${place}`]);
  // One that wants a credit for a credit does not lead in a circle.
  assert.deepEqual((await checkShop(ADDRESS, { fetch: shopOf(url => reply(401, needed.headers, url)) })).problems, ['This address needs a credit, and so does https://shop.example/credits?of=reports, where the shop sells them']);
  assert.equal(asked.length, 4);
  // The credits of another shop are no offer of this one.
  assert.deepEqual((await checkShop(ADDRESS, { fetch: async () => reply(401, creditNeeded('https://other.example/credits').headers) })).problems, ['The shop answers with the status 401 and does not ask for a payment']);
});
