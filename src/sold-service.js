import { createHash } from 'node:crypto';
import { connect } from 'node:net';

import { COINS } from './amounts.js';

/**
 * What a shop needs to sell a service that knows nothing about payments: which addresses cost what, and how to ask the service for
 * a buyer who has paid. `examples/selling-proxy.mjs` is such a shop.
 */

const ROUTE = /^([A-Z]+) (\/[^\s=]*)=(\d+(?:\.\d+)?|(?:[1-9]\d{0,6})?credits?)(?: (\S.*))?$/;
/** One payment for many requests, such as `100 requests=0.05`. */
const CREDIT = /^([1-9]\d{0,6}) requests=(\d+(?:\.\d+)?)(?: (\S.*))?$/, CREDITS = '/credits';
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
 *
 * `100 requests=0.05` sells a credit for so many requests, at `POST /credits`, and has the number as `requests`. `GET /report=credit` costs one of them, and is
 * `isCredit` in the place of an amount. `GET /large=10credits` costs ten of them, which is its `cost`.
 */
export function readRoutes(texts, asset) {
  const routes = texts.map(text => {
    const [, requests, total, about] = CREDIT.exec(text) ?? [], [, method, path, price, description] = requests === undefined ? ROUTE.exec(text) ?? [] : [text, 'POST', CREDITS, total, about ?? `${requests} requests`];
    const isCredit = /credits?$/.test(price), cost = isCredit ? parseInt(price, 10) || 1 : undefined, amount = price === undefined || isCredit ? 0n : readPrice(price, asset);
    // The official server gives a meaning to stars and colons in other places too, and to brackets and spaces.
    const isClear = (isCredit || amount > 0n) && isClearPath(path) && !/[*:[\]\s\uFFFD]|%[89A-F]/i.test(comparablePath(path.replace(/\/\*$/, '')));
    // That would be a price of ten ZNN with a description.
    if (!isCredit && /^credits?\b/.test(description)) refuse(`"${text}" has a space before "${description.split(' ')[0]}". Write "${price}credits"`);
    if (!isClear) refuse(`"${text}" does not say what to sell. It has to look like "GET /report=0.001"`);
    return { method, path, ...isCredit ? { isCredit, cost } : { amount: String(amount) }, ...requests === undefined ? {} : { requests: Number(requests) }, ...description === undefined ? {} : { description } };
  });
  const names = routes.map(({ method, path }) => `${method} ${comparablePath(path).toLowerCase()}`), twice = routes.find((_, index) => names.indexOf(names[index]) !== index);
  if (twice !== undefined) refuse(`${twice.method} ${twice.path} has two prices`);
  if (routes.length === 0) refuse('Nothing is for sale. Say what a request costs, for example "GET /report=0.001"');
  const hasCredit = routes.some(({ requests }) => requests !== undefined), needsCredit = routes.some(({ isCredit }) => isCredit);
  if (needsCredit && !hasCredit) refuse('Say what a credit costs too, for example "100 requests=0.05"');
  if (hasCredit && !needsCredit) refuse('Say what a credit is good for, for example "GET /report=credit"');
  const { requests: whole } = routes.find(({ requests }) => requests !== undefined) ?? {}, tooDear = routes.find(({ cost }) => cost > whole);
  // Somebody would buy a credit and could not use it.
  if (tooDear !== undefined) refuse(`${tooDear.method} ${tooDear.path} costs more than a whole credit of ${whole} requests`);
  if (hasCredit && routes.some(route => route.requests === undefined && routeOf([route], 'POST', CREDITS) !== undefined)) refuse(`POST ${CREDITS} is where buyers get their credit`);
  return routes.sort((a, b) => a.path.endsWith('*') - b.path.endsWith('*') || b.path.length - a.path.length);
}

function decoded(part) { try { return decodeURIComponent(part); } catch { return part; } }

/** The path as the official server compares it: letters in the place of their numbers, and no slash at the end. */
export const comparablePath = path => path.split('/').map(decoded).join('/').replace(/(.)\/$/, '$1');

/**
 * The first of the routes that a request is for, or undefined. They have to be in the order of `readRoutes`, and the path has to be a clear one. It
 * compares as the official server does: capital letters make no difference, and a star is good for the path before it too.
 */
export function routeOf(routes, method, path) {
  const asked = comparablePath(path);
  return routes.find(route => {
    const isStar = route.path.endsWith('/*'), known = comparablePath(isStar ? route.path.slice(0, -2) : route.path);
    return route.method === method && new RegExp(`^${known.replace(/[$()+.?^{|}]/g, '\\$&')}${isStar ? '(?:/.*)?' : ''}$`, 'is').test(asked);
  });
}

/**
 * How many requests a payment for a price buys that the shop does not remember. It gets what its money is worth today, so nobody has a large
 * credit for the price of a small one.
 */
export function requestsFor({ requests, amount }, asset, paid) {
  return paid.asset === asset && paid.amount !== amount ? Math.max(1, Number(BigInt(requests) * BigInt(paid.amount) / BigInt(amount))) : requests;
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

/** Buyers repeat a request after a 502 at once, because that often helps. After a 500 they do not. */
const failed = (error, reason, status = 502) => { throw new NothingSold({ status, body: JSON.stringify({ error }) }, reason); };

/**
 * Asks the service for a buyer who has paid. `service` is the address that comes before the path. The service hears who has paid
 * in `X-Paid-By` and `X-Paid-With`. Returns `{ status, type, body }`. Throws `NothingSold` if the service gives no goods.
 *
 * It has `patienceMs` for its answer. Only the first part of one that comes in parts has to be there by then: the text of a slow model can take
 * much longer. Node.js itself ends a connection on which nothing comes for five minutes.
 */
export async function askService({ patienceMs = SERVICE_MS, ...question }) {
  const patience = new AbortController(), timer = setTimeout(() => patience.abort(new Error('It took too long')), patienceMs);
  try { return await answerTo(question, patience.signal); } finally { clearTimeout(timer); }
}

async function answerTo({ service, authorization, request: { method, headers }, url: { pathname, search }, body, settlement: { payer, transaction } }, signal) {
  const passed = new Headers(PASSED.filter(name => headers[name] !== undefined).map(name => [name, headers[name]]));
  if (authorization !== undefined) passed.set('Authorization', authorization);
  // A credit that another program has opened in the same file may not say it.
  if (payer !== undefined) passed.set('X-Paid-By', payer);
  passed.set('X-Paid-With', transaction);
  const base = service.pathname.replace(/\/$/, '');
  // Newer official servers sell a HEAD like a GET. The buyer then gets no content, but the same payment has to be good for that later.
  const way = method === 'HEAD' ? 'GET' : method;
  let reply;
  try {
    reply = await fetch(`${service.origin}${base}${pathname}${search}`, {
      method: way, headers: passed, redirect: 'manual', signal, body: way === 'GET' ? undefined : body,
    });
  } catch (error) { failed('service_failed', `The service gave no answer to ${method} ${pathname}: ${error.cause?.code ?? error.message}`); }
  const { status } = reply, type = reply.headers.get('Content-Type') ?? 'application/octet-stream';
  if (status === 402) {
    await reply.body?.cancel();
    // A buyer with a credit would think that it is used up, and buy the next one.
    failed('service_failed', `The service wants money itself for ${method} ${pathname}`, 500);
  }
  if (status >= 300 && status < 400) {
    await reply.body?.cancel();
    failed('service_failed', `The service sends ${method} ${pathname} on to ${reply.headers.get('Location')}. Sell that address`, 500);
  }
  if (status < 300 && IN_PARTS.test(type)) return { status, type, body: reply.body };
  let content;
  try { content = Buffer.from(await reply.arrayBuffer()); } catch (error) { failed('service_failed', `The answer to ${method} ${pathname} broke off: ${error.cause?.code ?? error.message}`); }
  if (status >= 400) throw new NothingSold({ status, type, body: content }, `The service answered ${method} ${pathname} with ${status}`);
  return { status, type, body: content };
}
