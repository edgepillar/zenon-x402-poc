/** True if a reply comes in parts: a stream or another async iterable. */
export const isInParts = body => typeof body?.[Symbol.asyncIterator] === 'function';

/**
 * Forgets a running reply with `end`: at once if it has failed or is complete, and otherwise when its last part is
 * kept or its source has failed. The next request then starts anew or gets what was kept.
 */
export const endAfter = (reply, end) => reply.then(result => {
  if (result.body.kept === undefined) end();
  else result.body.kept.then(end, end);
  return result;
}, error => {
  end();
  throw error;
});

/** Sends a reply in parts on, and gives the whole one to `keep`. */
export function keepParts(body, keep) {
  const parts = new SharedParts(body);
  parts.kept = parts.whole.then(keep);
  parts.kept.catch(() => {}); // Whoever asks again starts anew.
  return parts;
}

/**
 * Reads a source to its end, also if nobody listens any more. Everybody who listens gets all parts from the first one
 * on, each as soon as it is there. `whole` resolves with all of them together, and fails if the source does.
 */
class SharedParts {
  #parts = [];
  #end;
  #news = Promise.withResolvers();

  constructor(source) {
    this.whole = this.#read(source);
    this.whole.catch(() => {}); // Whoever listens sees it.
  }

  #tell() {
    const { resolve } = this.#news;
    this.#news = Promise.withResolvers();
    resolve();
  }

  async #read(source) {
    try {
      for await (const part of source) {
        this.#parts.push(Buffer.from(part));
        this.#tell();
      }
      this.#end = {};
      return Buffer.concat(this.#parts);
    } catch (error) {
      this.#end = { error };
      throw error;
    } finally { this.#tell(); }
  }

  async* [Symbol.asyncIterator]() {
    for (let index = 0; ; index += 1) {
      while (index >= this.#parts.length) {
        if (this.#end !== undefined) {
          if ('error' in this.#end) throw this.#end.error;
          return;
        }
        await this.#news.promise;
      }
      yield this.#parts[index];
    }
  }
}
