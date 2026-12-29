/**
 * A proxy answers like this while the shop behind it does not, for example because the shop starts again. So it does, with
 * the first of these, if somebody asks more often than it allows. The shop has not seen such a request.
 */
export const isWithoutShop = ({ status }) => [429, 502, 503, 504].includes(status);

/**
 * Lets go of a reply without its content. Nobody waits for the end of this: Next.js hands out
 * replies whose content it shares, and there it never comes.
 */
export function discard({ body }) { body?.cancel().catch(() => {}); }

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
