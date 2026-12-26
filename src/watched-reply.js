import { decodeB64Json } from './x402-wire.js';

/**
 * The receipt of a reply, or null if there is none that somebody can read. The shop may have
 * delivered all the same, so this never fails.
 */
export function readReceipt({ headers }) {
  try {
    const receipt = decodeB64Json(headers.get('PAYMENT-RESPONSE'));
    return typeof receipt.success === 'boolean' ? receipt : null;
  } catch { return null; }
}

/** The same reply, but `onLost` learns it if the connection ends before the end of the content. */
export function watchReply(reply, onLost) {
  if (reply.body === null) return reply;
  const { status, statusText, headers, url } = reply, reader = reply.body.getReader();
  const content = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        onLost();
        controller.error(error);
      }
    },
    cancel: reason => reader.cancel(reason),
  }, { highWaterMark: 0 });
  return Object.defineProperty(new Response(content, { status, statusText, headers }), 'url', { value: url });
}
