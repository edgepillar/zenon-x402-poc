import assert from 'node:assert/strict';
import test from 'node:test';

import { zenonPaywall } from '../src/x402-paywall.js';

const ZNN = 'zts1znnxxxxxxxxxxxxx9z4ulx', network = 'zenon:testnet';
const offer = { scheme: 'exact', network, asset: ZNN, amount: '100000' }, usdc = { ...offer, network: 'eip155:84532', asset: '0x0' };
const resource = { url: 'https://shop.example/report?day=1&unit=c', description: 'The report of today' };
const has = (page, ...texts) => { for (const text of texts) assert.equal(page.includes(text), true, `${text}\n${page}`); };

test('the page for a browser says what the address costs and who can pay', () => {
  const page = zenonPaywall.generateHtml({ resource, accepts: [offer] }, { appName: 'My shop' });
  has(page, '<title>The report of today</title>', '<p>My shop</p>', '0.001 ZNN', 'https://shop.example/report?day=1&#38;unit=c', '#readme" rel="noreferrer">x402</a>');
  assert.equal(page.includes('other networks'), false);
  // Without a description, the path has to be enough.
  has(zenonPaywall.generateHtml({ resource: { url: resource.url }, accepts: [offer] }), '<h1>/report</h1>');
  has(zenonPaywall.generateHtml({ resource, accepts: [usdc, offer] }), '0.001 ZNN', 'also takes coins of other networks');
});

test('nothing from outside becomes a part of the page', () => {
  const bad = '"><script>alert(1)</script>\'';
  const page = zenonPaywall.generateHtml({ resource: { url: `https://shop.example/${bad}`, description: bad }, accepts: [{ ...offer, asset: bad }] }, { appName: bad });
  assert.doesNotMatch(page, /<script|alert\(1\)<\/script>|src=/);
  has(page, '&#34;&#62;&#60;script&#62;');
  // The page needs no program and nothing from another address.
  assert.deepEqual([...page.matchAll(/https:\/\/[^/"]+/g)].map(([address]) => address).filter(address => !/github\.com$|shop\.example$/.test(address)), []);
});

test('the page also fits into the builder of @x402/paywall', () => {
  assert.deepEqual([offer, usdc].map(zenonPaywall.supports), [true, false]);
  // There it gets the chosen offer first.
  assert.equal(zenonPaywall.generateHtml(offer, { resource, accepts: [offer] }, {}), zenonPaywall.generateHtml({ resource, accepts: [offer] }));
});

test('an address that costs only other coins makes no promise about ZNN', () => {
  const page = zenonPaywall.generateHtml({ resource, accepts: [usdc] });
  has(page, 'This costs coins of another network', 'can, with x402. Give');
  assert.doesNotMatch(page, /ZNN|github/);
});
