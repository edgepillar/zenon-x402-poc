// One of the facilitators in test/several-copies.test.mjs that share a folder. It writes the steps of
// a payment into the journal as a real one does, but at slightly different times.
import { setTimeout as sleep } from 'node:timers/promises';

import { PaymentJournals } from '../src/payment-journals.js';
import { included, requirement, validated } from './validated-payment.mjs';

const [, , folder] = process.argv, journals = new PaymentJournals({ directory: folder, allowedRoot: folder });
const moment = milliseconds => sleep(Math.random() * milliseconds);

process.on('message', async transactionHash => {
  const input = validated(transactionHash), { authorizationKey: key } = input;
  try {
    await moment(12);
    await journals.findByTransactionHash(transactionHash);
    await journals.putValidated(input);
    await journals.updateEvidence(key, transactionHash, 'SUBMISSION_ACKNOWLEDGED');
    await moment(8);
    // Its node can be a momentum ahead of the others.
    await journals.updateEvidence(key, transactionHash, 'MOMENTUM_INCLUDED', included(Math.random() < 0.5 ? 1 : 2));
    const { deliveryClaimed } = await journals.markDeliveryPending(key, transactionHash, requirement);
    process.send(deliveryClaimed ? 'success' : 'duplicate');
  } catch (error) { process.send(String(error.code ?? error)); }
});
process.send('ready');
