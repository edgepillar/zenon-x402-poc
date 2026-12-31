import { createHash } from 'node:crypto';
import { connect } from 'node:net';

import { COINS } from './amounts.js';

/**
 * What a shop needs to sell a service that knows nothing about payments: which addresses cost what, and how to ask the service for
 * a buyer who has paid. `examples/selling-proxy.mjs` is such a shop.
 */

const ROUTE = /^([A-Z]+) (\/[^\s=]*)=(\d+(?:\.\d+)?)(?: (\S.*))?$/;
const DECIMALS = 8, CONNECT_MS = 3_000, SERVICE_MS = 5 * 60_000;
/** The parts of a reply go to the buyer as they come. Everything else goes out as a whole. */
const IN_PARTS = /^(?:text\/event-stream|application\/(?:x-)?ndjson)\b/i;
/**
 * The service gets only these headers of a buyer. Others could change what it does after the price is clear, for example
 * `X-HTTP-Method-Override` or `X-Original-URL`.
 */
const PASSED = ['accept', 'accept-language', 'authorization', 'content-type', 'user-agent'];
/**
 * A path that everybody reads in the same way. The program that takes the money and the service behind it may disagree about an
 * escaped slash, dot or percent sign, about two slashes, and about what comes after a semicolon. Somebody could pay for a cheap address then and get an expensive one.
 */
const CLEAR = /^(?=\/)(?:\/(?:[\w.~!$&'()*+,=:@-]|%(?:20|22|3C|3E|5B|5D|5E|60|7B|7C|7D|[89A-F][0-9A-F]))+)*\/?$/i;

export const isClearPath = path => CLEAR.test(path);

function refuse(message) { throw Object.assign(new Error(message), { code: 'route_invalid' }); }

/** An amount in the smallest units. ZNN and QSR have eight decimals. Of another token, nobody here knows them. */
function readPrice(text, asset) {
  const hasDecimals = Object.values(COINS).includes(asset), [whole, part = ''] = text.split('.');
  if (part.length > (hasDecimals ? DECIMALS : 0)) return 0n;
  return BigInt(whole + (hasDecimals ? part.padEnd(DECIMALS, '0') : ''));
}

/**
 * Reads what somebody sells, for example `GET /report=0.001 The report of today`: the method, the path, the price and a
 * description. A path can end with `/*`. Returns `{ method, path, amount, description }` for each. An exact path comes before one with a star, so its own
 * price counts.
 */
export function readRoutes(texts, asset) {
  const routes = texts.map(text => {
    const [, method, path, price, description] = ROUTE.exec(text) ?? [], amount = price === undefined ? 0n : readPrice(price, asset);
    // The official server gives a meaning to stars and colons in other places too.
    const isClear = amount > 0n && isClearPath(path) && !/[*:]/.test(path.replace(/\/\*$/, ''));
    if (!isClear) refuse(`"${text}" does not say what to sell. It has to look like "GET /report=0.001"`);
    return { method, path, amount: String(amount), ...description === undefined ? {} : { description } };
  });
  const names = routes.map(({ method, path }) => `${method} ${path}`), twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined) refuse(`${twice} has two prices`);
  if (routes.length === 0) refuse('Nothing is for sale. Say what a request costs, for example "GET /report=0.001"');
  return routes.sort((a, b) => a.path.endsWith('*') - b.path.endsWith('*') || b.path.length - a.path.length);
}

/** Whether a program listens at the address of the service. Nobody should pay while it is away. */
export function isThere({ protocol, hostname, port }) {
  return new Promise(resolve => {
    const end = answer => {
      socket.destroy();
      resolve(answer);
    };
    const socket = connect({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) || (protocol === 'https:' ? 443 : 80), timeout: CONNECT_MS });
    socket.once('connect', () => end(true)).once('timeout', () => end(false)).once('error', () => end(false));
  });
}

/** Reads the content of a request, or gives null if it is larger than `most` bytes. */
export async function readBody(request, most) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > most) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** A payment is only for one content. Another one with the same payment gets 409. */
export const nameOfBody = body => (body.length === 0 ? '' : createHash('sha256').update(body).digest('hex'));

/** An answer of the service that is no goods. The shop does not keep it, so the same payment is good for another try. */
export class NothingSold extends Error {
  constructor(reply, reason) {
    super(reason);
    this.reply = reply;
  }
}

const failed = (error, reason) => { throw new NothingSold({ status: 502, body: JSON.stringify({ error }) }, reason); };

/**
 * Asks the service for a buyer who has paid. `service` is the address that comes before the path. The service hears who has paid
 * in `X-Paid-By` and `X-Paid-With`. Returns `{ status, type, body }`. Throws `NothingSold` if the service gives no goods.
 */
export async function askService({ service, authorization, request: { method, headers }, url: { pathname, search }, body, settlement: { payer, transaction } }) {
  const passed = new Headers(PASSED.filter(name => headers[name] !== undefined).map(name => [name, headers[name]]));
  if (authorization !== undefined) passed.set('Authorization', authorization);
  passed.set('X-Paid-By', payer);
  passed.set('X-Paid-With', transaction);
  const base = service.pathname.replace(/\/$/, '');
  // Newer official servers sell a HEAD like a GET. The buyer then gets no content, but the same payment has to be good for that later.
  const way = method === 'HEAD' ? 'GET' : method;
  let reply;
  try {
    reply = await fetch(`${service.origin}${base}${pathname}${search}`, {
      method: way, headers: passed, redirect: 'manual', signal: AbortSignal.timeout(SERVICE_MS), body: way === 'GET' ? undefined : body,
    });
  } catch (error) { failed('service_failed', `The service gave no answer to ${method} ${pathname}: ${error.cause?.code ?? error.message}`); }
  const { status } = reply, type = reply.headers.get('Content-Type') ?? 'application/octet-stream';
  if (status >= 300 && status < 400) {
    await reply.body?.cancel();
    failed('service_failed', `The service sends ${method} ${pathname} on to ${reply.headers.get('Location')}. Sell that address`);
  }
  if (status < 300 && IN_PARTS.test(type)) return { status, type, body: reply.body };
  let content;
  try { content = Buffer.from(await reply.arrayBuffer()); } catch (error) { failed('service_failed', `The answer to ${method} ${pathname} broke off: ${error.cause?.code ?? error.message}`); }
  if (status >= 400) throw new NothingSold({ status, type, body: content }, `The service answered ${method} ${pathname} with ${status}`);
  return { status, type, body: content };
}
