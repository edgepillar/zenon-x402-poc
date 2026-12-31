import assert from 'node:assert/strict';
import test from 'node:test';

import { isOfferFor, leaveUnanswered, onlyOwnOffers } from '../src/offered-address.js';
import { decodeB64Json, encodeB64Json } from '../src/x402-wire.js';
import { readReceipt } from '../src/zenon-fetch.js';

const ADDRESS = 'https://shop.example/report?day=1';

test('an offer is for the address that the buyer asked for, with or without its query', () => {
  const offers = [ADDRESS, 'https://shop.example/report', 'https://shop.example/report?day=2', 'https://shop.example/other', 'http://shop.example/report', 'https://other.example/report'];
  assert.deepEqual(offers.map(url => isOfferFor(ADDRESS, { url })), [true, true, false, false, false, false]);
});

test('a client that does not look at the address gets no offer of another shop for ZNN', async () => {
  const ask = ({ status = 402, url = 'https://other.example/report', network = 'zenon:testnet', headers } = {}) => {
    const challenge = { x402Version: 2, resource: { url }, accepts: [{ network: 'eip155:8453', asset: 'USDC' }, { network, asset: 'ZNN' }] };
    const reply = new Response('a body', { status, headers: headers ?? { 'PAYMENT-REQUIRED': encodeB64Json(challenge) } });
    Object.defineProperty(reply, 'url', { value: ADDRESS });
    return onlyOwnOffers(async (...call) => { assert.deepEqual(call, [ADDRESS, { method: 'POST' }]); return reply; })(ADDRESS, { method: 'POST' });
  };
  await assert.rejects(ask(), { message: `The offer is for https://other.example/report, not for ${ADDRESS}` });
  // The payment for another coin does not name what it pays for, so its shop may not know its own address.
  for (const change of [{ url: ADDRESS }, { network: 'eip155:84532' }, { status: 200 }, { headers: {} }]) {
    assert.equal(await (await ask(change)).text(), 'a body');
  }
});

test('nobody pays for a HEAD, which gets no content', async () => {
  const headers = { 'PAYMENT-REQUIRED': encodeB64Json({ x402Version: 2, resource: { url: ADDRESS }, accepts: [{ network: 'zenon:testnet', asset: 'ZNN' }] }) };
  const ask = onlyOwnOffers(async () => Object.defineProperty(new Response(null, { status: 402, headers }), 'url', { value: ADDRESS }));
  for (const call of [[ADDRESS, { method: 'HEAD' }], [ADDRESS, { method: 'head' }], [new Request(ADDRESS, { method: 'HEAD' })]]) await assert.rejects(ask(...call), { code: 'no_content' });
  for (const call of [[ADDRESS], [ADDRESS, {}], [ADDRESS, { method: 'POST' }], [new Request(ADDRESS)]]) assert.equal((await ask(...call)).status, 402);
});

test('an offer that nobody can read gets a sentence, and a strange address does not matter for another coin', async () => {
  const usd = { network: 'eip155:8453', asset: 'USDC' }, zenon = { network: 'zenon:testnet', asset: 'ZNN' };
  const ask = offer => {
    const header = typeof offer === 'string' ? offer : encodeB64Json(offer);
    const reply = new Response('a body', { status: 402, headers: { 'PAYMENT-REQUIRED': header } });
    return onlyOwnOffers(async () => Object.defineProperty(reply, 'url', { value: ADDRESS }))(ADDRESS);
  };
  const unreadable = { message: 'The shop wants a payment, but nobody can read its offer' };
  for (const offer of ['', 'hello', 'bnVsbA==', {}, { accepts: {} }, { accepts: [null] }, { accepts: [{}] }, { accepts: [{ ...zenon, asset: 5 }] }]) {
    await assert.rejects(ask(offer), unreadable, JSON.stringify(offer));
  }
  for (const resource of [undefined, null, {}, { url: 5 }, { url: '/report' }]) {
    await assert.rejects(ask({ resource, accepts: [usd, zenon] }), { message: /^The offer is for .*, not for https:/ }, JSON.stringify(resource));
    assert.equal((await ask({ resource, accepts: [usd] })).status, 402);
  }
});

test('a paid reply that breaks off leaves its payment for the next request', async () => {
  const reopened = [], wallet = { reopen: payment => reopened.push(payment.id) };
  const buy = async (id, { receipt = { success: true }, breaks = true, by = 'zenon:testnet', asRequest = false } = {}) => {
    const content = new ReadableStream({ pull(controller) {
      controller.enqueue(new TextEncoder().encode('half'));
      if (breaks) controller.error(new TypeError('terminated'));
      else controller.close();
    } });
    const paid = { headers: { 'PAYMENT-SIGNATURE': encodeB64Json({ id, accepted: { network: by } }) } };
    const reply = new Response(content, { headers: { 'PAYMENT-RESPONSE': encodeB64Json(receipt), 'X-Other': 'kept' } });
    const pay = onlyOwnOffers(async () => reply, wallet), result = await (asRequest ? pay(new Request(ADDRESS, paid)) : pay(ADDRESS, paid));
    assert.deepEqual([result.status, result.headers.get('X-Other')], [200, 'kept']);
    return result.text();
  };
  assert.equal(await buy('complete', { breaks: false }), 'half');
  await assert.rejects(buy('broken'), { message: 'terminated' });
  await assert.rejects(buy('request', { asRequest: true }), { message: 'terminated' });
  // The seller took no money, or another coin.
  await assert.rejects(buy('refused', { receipt: { success: false } }), { message: 'terminated' });
  await assert.rejects(buy('dollars', { by: 'eip155:8453' }), { message: 'terminated' });
  assert.deepEqual(reopened, ['broken', 'request']);
});

test('a receipt that nobody can read does not cost the reply', async () => {
  const wallet = { reopen: () => assert.fail('nobody knows whether this was paid') };
  const encode = text => Buffer.from(text).toString('base64');
  for (const receipt of ['', 'not base64!', ...['nonsense', 'null', '"text"', '[]', '{}', '{"success":"yes"}'].map(encode)]) {
    const reply = new Response('goods', { headers: { 'PAYMENT-RESPONSE': receipt } });
    assert.equal(readReceipt(reply), null, receipt);
    assert.equal(await (await onlyOwnOffers(async () => reply, wallet)(ADDRESS)).text(), 'goods', receipt);
  }
  // Some shops leave out the end of the text, as the official client allows.
  const [short, long] = [{ success: true, transaction: 'a' }, { success: true, transaction: 'ab' }].map(receipt => encodeB64Json(receipt));
  assert.notEqual(short.replaceAll('=', '') + long.replaceAll('=', ''), short + long);
  for (const receipt of [short, long]) {
    assert.equal(readReceipt(new Response('', { headers: { 'PAYMENT-RESPONSE': receipt.replaceAll('=', '') } })).success, true);
  }
  const refusal = { success: false, errorReason: 'insufficient_funds' };
  assert.deepEqual(readReceipt(new Response('', { headers: { 'PAYMENT-RESPONSE': encodeB64Json(refusal) } })), refusal);
  assert.equal(readReceipt(new Response()), null);
});

test('an official client sends a payment for an earlier offer first, and pays anew only if the seller refuses it', async () => {
  const offer = { x402Version: 2, resource: { url: ADDRESS }, accepts: [{ network: 'zenon:testnet', asset: 'ZNN' }] }, old = { id: 'old', accepted: { network: 'zenon:testnet' } };
  const ask = async (answer, { isOnNetwork = false } = {}) => {
    const events = [], shown = [], wallet = {
      paidBefore: async asked => (assert.deepEqual(asked, offer), old), finish: async (payment, receipt) => events.push(['finish', receipt?.success ?? 'unknown']),
      undelivered: () => events.push('undelivered'), delivered: async () => isOnNetwork, reopen: () => events.push('reopen'),
    };
    const pay = onlyOwnOffers(async (input, init) => {
      const request = new Request(input, init), payment = request.headers.get('PAYMENT-SIGNATURE');
      shown.push([payment && decodeB64Json(payment).id, await request.text()]);
      const reply = payment === null ? new Response('buy', { status: 402, headers: { 'PAYMENT-REQUIRED': encodeB64Json(offer) } }) : answer();
      return Object.defineProperty(reply, 'url', { value: ADDRESS });
    }, wallet);
    const reply = await pay(new Request(ADDRESS, { method: 'POST', body: 'a question' })).then(async reply => [reply.status, await reply.text()], error => error.message);
    // The second request has the same content.
    assert.deepEqual(shown, [[null, 'a question'], ['old', 'a question']]);
    return [reply, events];
  };
  const answer = (status, receipt) => () => new Response('goods', { status, headers: receipt === undefined ? {} : { 'PAYMENT-RESPONSE': encodeB64Json({ network: 'zenon:testnet', transaction: '', ...receipt }) } });
  assert.deepEqual(await ask(answer(200, { success: true })), [[200, 'goods'], [['finish', true]]]);
  assert.deepEqual(await ask(answer(500, { success: true })), [[500, 'goods'], ['undelivered', ['finish', true]]]);
  // Without a receipt, only the network knows.
  assert.deepEqual(await ask(answer(200), { isOnNetwork: true }), [[200, 'goods'], [['finish', 'unknown']]]);
  // The official client gets the offer of now.
  assert.deepEqual(await ask(answer(200)), [[402, 'buy'], [['finish', 'unknown']]]);
  assert.deepEqual(await ask(answer(402, { success: false, errorReason: 'duplicate_settlement' })), [[402, 'buy'], [['finish', false]]]);
  assert.deepEqual(await ask(() => { throw new TypeError('fetch failed'); }), ['fetch failed', [['finish', 'unknown']]]);
});

test('a paid request that gets no reply leaves its payment for the next one at once', async () => {
  const finished = [], wallet = { finish: async (payment, receipt) => finished.push([payment.id, receipt]) }, lost = new TypeError('fetch failed');
  const ask = onlyOwnOffers(async () => { throw lost; }, wallet), headers = (id, network) => ({ 'PAYMENT-SIGNATURE': encodeB64Json({ id, accepted: { network } }) });
  await assert.rejects(ask(ADDRESS), lost);
  await assert.rejects(ask(ADDRESS, { headers: headers('dollars', 'eip155:84532') }), lost);
  await assert.rejects(ask(ADDRESS, { headers: headers('a', 'zenon:testnet') }), lost);
  await assert.rejects(ask(new Request(ADDRESS, { headers: headers('b', 'zenon:testnet') })), lost);
  assert.deepEqual(finished, [['a', undefined], ['b', undefined]]);
  await assert.rejects(onlyOwnOffers(async () => { throw lost; })(ADDRESS, { headers: headers('no wallet', 'zenon:testnet') }), lost);
});

test('a paid call of a tool that ends without an answer leaves its payment for the next call', async () => {
  const finished = [], gone = new Error('Request timed out'), wallet = { finish: async (...values) => finished.push(values) };
  const answer = { content: [] }, paid = (id, network) => ({ name: 'report', _meta: { 'x402/payment': { id, accepted: { network } } } });
  const client = { calls: 0, async callTool(request, schema, { fails }) {
    this.calls += 1;
    if (fails) throw gone;
    return answer;
  } };
  assert.equal(leaveUnanswered(client, wallet), client);
  assert.equal(await client.callTool(paid('answered', 'zenon:testnet'), undefined, { fails: false }), answer);
  for (const request of [{ name: 'report' }, paid('dollars', 'eip155:84532'), paid('unanswered', 'zenon:testnet')]) {
    await assert.rejects(client.callTool(request, undefined, { fails: true }), gone);
  }
  assert.deepEqual([client.calls, finished.map(([{ id }, receipt]) => [id, receipt])], [4, [['unanswered', undefined]]]);
});

test('a shop whose work fails after a payment leaves it for the next request', async () => {
  const failed = [], wallet = { undelivered: payment => failed.push(payment.id), reopen: () => assert.fail('the reply is complete') };
  const receipt = success => ({ 'PAYMENT-RESPONSE': encodeB64Json({ success, transaction: '', network: 'zenon:testnet' }) });
  for (const [id, status, headers, network = 'zenon:testnet'] of [
    ['delivered', 200, receipt(true)], ['not found', 404, receipt(true)], ['failed', 500, receipt(true)], ['late', 504, receipt(true)],
    ['refused', 500, receipt(false)], ['unknown', 502, {}], ['another coin', 500, receipt(true), 'eip155:84532'],
  ]) {
    const ask = onlyOwnOffers(async () => Object.defineProperty(new Response('x', { status, headers }), 'url', { value: ADDRESS }), wallet);
    const reply = await ask(ADDRESS, { headers: { 'PAYMENT-SIGNATURE': encodeB64Json({ id, accepted: { network } }) } });
    assert.deepEqual([reply.status, await reply.text()], [status, 'x']);
  }
  assert.deepEqual(failed, ['failed', 'late']);
});
