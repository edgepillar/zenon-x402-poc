import assert from 'node:assert/strict';
import { get } from 'node:https';

// What every browser sends when somebody opens an address.
const BROWSER = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};

/** Opens a paid address as a person does. The page has to contain this text, and the offer is there as for any program. */
export async function assertOwnPage({ tls, node }, url, text) {
  const before = node.published.length;
  const reply = await new Promise((resolve, reject) => { get(url, { ca: tls.cert, headers: BROWSER }, resolve).once('error', reject); });
  const page = (await reply.setEncoding('utf8').toArray()).join('');
  assert.deepEqual([reply.statusCode, /^text\/html/.test(reply.headers['content-type']), 'payment-required' in reply.headers], [402, true, true]);
  assert.equal(page.includes(text), true, page.slice(0, 2_000));
  assert.equal(node.published.length, before);
}
