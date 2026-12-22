const PAID = Symbol('paid');

/**
 * Zenon for the official x402 client (`@x402/core`).
 *
 * The official client hands a scheme only the chosen offer, but a Zenon payment
 * also signs the resource. The hook below keeps the whole challenge until then.
 *
 * A challenge is paid once. After an unclear reply, send the same payment again:
 * a second one would spend twice. `StoredZenonPayments` does this also after a
 * restart. No token counts as a default asset, so the official client pays only a
 * token that its owner allowed, up to their limit.
 */
export class ExactZenonScheme {
  #zenonClient;
  #challenges = new WeakMap();

  scheme = 'exact';

  schemeHooks = {
    onBeforePaymentCreation: async ({ paymentRequired, selectedRequirements }) => {
      if (this.#challenges.get(selectedRequirements) === PAID) {
        throw new Error('exact_zenon_challenge_already_paid');
      }
      this.#challenges.set(selectedRequirements, paymentRequired);
    },
    onPaymentResponse: async ({ paymentPayload, settleResponse }) => {
      await this.#zenonClient.finish?.(paymentPayload, settleResponse);
    },
  };

  /** Takes the `ExactZenonClient` that holds the wallet and the chain policy, or a `StoredZenonPayments` around it. */
  constructor(zenonClient) {
    this.#zenonClient = zenonClient;
  }

  async createPaymentPayload(x402Version, requirements) {
    const paymentRequired = this.#challenges.get(requirements);
    if (paymentRequired === undefined || paymentRequired === PAID) {
      throw new Error('exact_zenon_challenge_missing');
    }
    this.#challenges.set(requirements, PAID);
    try {
      const { payload } = await this.#zenonClient.createPaymentPayload(paymentRequired, requirements);
      return { x402Version, payload };
    } catch (error) {
      // Nothing left this process, so the caller may try again.
      this.#challenges.delete(requirements);
      throw error;
    }
  }
}
