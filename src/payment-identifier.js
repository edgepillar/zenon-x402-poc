import { sha256Hex } from './canonical.js';

/**
 * With this extension of x402, a shop gives the same reply again to the same payment and its
 * identifier. The identifier follows from the secret of the payment. So it is still the same
 * after a restart, and nobody else can guess it.
 */
export const PaymentIdentifier = {
  key: 'payment-identifier',
  async enrichPaymentPayload(payment, { extensions }) {
    if (extensions?.[this.key] === undefined) return payment;
    const id = `pay_${sha256Hex(`${this.key} ${payment.payload.salt}`)}`;
    return { ...payment, extensions: { [this.key]: { info: { id } } } };
  },
};
