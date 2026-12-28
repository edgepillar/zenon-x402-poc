import { createHash, randomUUID, sign } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { discard, isWithoutShop, watchReply } from './watched-reply.js';

const PAUSE_MS = 3_000, TRIES = 6;
const MOST = 1_000;
// The seller has never charged the request and nothing is left of its credit, or its reply is forgotten.
const NOT_GOOD = [401, 402, 410];

/** What a request asks for. */
const contentOf = ({ method = 'GET', url, body = '' }) => (
  [method, new URL(url).href, createHash('sha256').update(body).digest('hex')].join('\n')
);

/** The signature covers everything that the seller acts on. */
export const signedBytes = ({ credit, request, ...content }) => (
  Buffer.from(['zenon-x402-credits-v1', credit, request, contentOf(content)].join('\n'))
);

/** The `Authorization` of one request. `request` is an id of the buyer's choice, new for each request. */
export function authorizeCreditRequest(privateKey, { credit, request, ...content }) {
  const signature = sign(null, signedBytes({ credit, request, ...content }), privateKey);
  return `Credits ${credit}.${request}.${signature.toString('base64url')}`;
}

/**
 * Sends signed requests, and remembers those whose reply did not arrive whole. The seller charges each signature
 * once, so the same one gets such a reply for nothing.
 */
export class CreditRequests {
  #lost = [];

  /** Sends a new request. `init` is that of `fetch`, and can have an id of the caller as `request`. */
  async send({ privateKey, credit }, url, init = {}) {
    const { method, body, request = randomUUID() } = init;
    return this.#send(authorizeCreditRequest(privateKey, { credit, request, method, url, body }), url, init);
  }

  /**
   * After a lost connection this sends the same request once more. While a proxy answers for a seller who starts
   * again, it does that for up to 15 seconds.
   */
  async #send(authorization, url, { method = 'GET', body, headers, request, ...options }) {
    const all = new Headers(headers), content = contentOf({ method, url, body });
    all.set('Authorization', authorization);
    const send = () => fetch(url, { ...options, method, body, headers: all });
    // A caller with an id of their own repeats the request themselves.
    const onLost = () => {
      if (request !== undefined || this.#lost.some(lost => lost.authorization === authorization)) return;
      this.#lost.push({ content, authorization });
      if (this.#lost.length > MOST) this.#lost.shift();
    };
    for (let left = TRIES; ; left -= 1) {
      const reply = await send().catch(send).catch(error => {
        onLost();
        throw error;
      });
      if (left === 1 || !isWithoutShop(reply)) {
        // A seller who has failed does the work again for the same request.
        if (reply.status >= 500) onLost();
        return watchReply(reply, onLost);
      }
      discard(reply);
      // If the request ends meanwhile, the next one fails at once.
      await sleep(PAUSE_MS, undefined, { signal: options.signal ?? undefined }).catch(() => {});
    }
  }

  /** The reply to an earlier request for the same that has lost it, or `null` if there is none. */
  async repeat(url, init = {}) {
    if (init.request !== undefined || this.#lost.length === 0) return null;
    const content = contentOf({ ...init, url }), index = this.#lost.findIndex(lost => lost.content === content);
    if (index === -1) return null;
    const [{ authorization }] = this.#lost.splice(index, 1), reply = await this.#send(authorization, url, init);
    if (!NOT_GOOD.includes(reply.status)) return reply;
    discard(reply);
    return null;
  }
}
