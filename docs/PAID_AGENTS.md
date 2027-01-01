# Let agents pay agents

[A2A](https://a2a-protocol.org/) is the protocol with which agents give each other tasks. x402
defines how such a task can cost money. This page shows an agent that sells reports for ZNN and an
agent that buys one. Both use the official [`@a2a-js/sdk`](https://www.npmjs.com/package/@a2a-js/sdk)
and x402 packages. This works only on the testnet.

To sell tools to a language model, [MCP](PAID_MCP_TOOLS.md) is the usual way.

Both programs need these packages:

```sh
npm install --allow-git=root @a2a-js/sdk@1.3.0 @x402/core@2.35.0 express github:edgepillar/zenon-x402-poc
```

They also need the settings of the public testnet. This writes them into a file for
`node --env-file=network.env`:

```sh
node node_modules/zenon-x402-poc/examples/settings.mjs network.env
```

## The agent that sells

Save this as `seller.mjs`. Put your address into `payTo`, and the public address of your agent into `AGENT`.

```js
import { randomUUID } from 'node:crypto';
import {
  A2A_PROTOCOL_VERSION, AGENT_CARD_PATH, AgentCard, Message, Task, TaskArtifactUpdateEvent, TaskStatusUpdateEvent,
} from '@a2a-js/sdk';
import { AgentEvent, DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server';
import { UserBuilder, agentCardHandler, jsonRpcHandler } from '@a2a-js/sdk/server/express';
import { x402ResourceServer } from '@x402/core/server';
import express from 'express';
import { ExactZenonServerScheme } from 'zenon-x402-poc/exact/server';
import { acceptUsedPayments } from 'zenon-x402-poc/paid-replies';
import { createZenonFacilitator } from 'zenon-x402-poc/facilitator';

const AGENT = 'https://agent.example';
const payments = new x402ResourceServer(acceptUsedPayments(createZenonFacilitator()))
  .register('zenon:testnet', new ExactZenonServerScheme());
await payments.initialize();

/** Each task has an address of its own, so a payment is good for this task only. */
async function createOffer(taskId, error) {
  const accepts = await payments.buildPaymentRequirements({
    scheme: 'exact', network: 'zenon:testnet', payTo: 'z1...', maxTimeoutSeconds: 60,
    price: { amount: '100000', asset: 'zts1znnxxxxxxxxxxxxx9z4ulx' },
  });
  return payments.createPaymentRequiredResponse(accepts, { url: `${AGENT}/tasks/${taskId}` }, error);
}

const reports = {
  async execute({ userMessage, task, taskId, contextId }, events) {
    const tell = (state, text, metadata) => events.publish(AgentEvent.statusUpdate(TaskStatusUpdateEvent.fromJSON({
      taskId, contextId,
      status: { state, message: { messageId: randomUUID(), taskId, contextId, role: 'ROLE_AGENT', parts: [{ text }], metadata } },
    })));
    const askForPayment = async error => tell('TASK_STATE_INPUT_REQUIRED', 'A report costs 0.001 ZNN.', {
      'x402.payment.status': 'payment-required', 'x402.payment.required': await createOffer(taskId, error),
    });
    if (task === undefined) {
      events.publish(AgentEvent.task(Task.fromJSON({
        id: taskId, contextId, status: { state: 'TASK_STATE_SUBMITTED' }, history: [Message.toJSON(userMessage)],
      })));
      return askForPayment();
    }

    const payment = userMessage.metadata?.['x402.payment.payload'];
    if (payment === undefined) return askForPayment();
    const { accepts } = await createOffer(taskId), offer = payments.findMatchingRequirements(accepts, payment);
    if (offer === undefined) return askForPayment('invalid_payment_requirements');
    const receipt = await payments.settlePayment(payment, offer);
    // The network needs more time. The buyer sends the same payment again.
    if (receipt.errorReason === 'settlement_pending') return askForPayment('settlement_pending');
    if (!receipt.success) {
      return tell('TASK_STATE_FAILED', 'The payment failed.', {
        'x402.payment.status': 'payment-failed', 'x402.payment.error': receipt.errorReason, 'x402.payment.receipts': [receipt],
      });
    }

    let text;
    try { text = `All about ${task.history[0].parts[0].content.value}`; } catch (error) {
      // The buyer has paid. The task stays open, and the same payment is good for another try.
      console.error(error);
      return askForPayment('work_failed');
    }
    events.publish(AgentEvent.artifactUpdate(TaskArtifactUpdateEvent.fromJSON({
      taskId, contextId, artifact: { artifactId: randomUUID(), parts: [{ text }] },
    })));
    return tell('TASK_STATE_COMPLETED', 'Here is your report.', {
      'x402.payment.status': 'payment-completed', 'x402.payment.receipts': [receipt],
    });
  },
  async cancelTask() {},
};

const card = AgentCard.fromJSON({
  name: 'Reports', description: 'Sells reports about anything', version: '1.0.0',
  supportedInterfaces: [{ url: AGENT, protocolBinding: 'JSONRPC', protocolVersion: A2A_PROTOCOL_VERSION }],
  capabilities: { extensions: [{ uri: 'https://github.com/google-a2a/a2a-x402/v0.1', required: true }] },
  defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'],
  skills: [{ id: 'report', name: 'Report', description: 'A report about a subject', tags: ['report'] }],
});
const requestHandler = new DefaultRequestHandler(card, new InMemoryTaskStore(), reports);
const app = express();
app.use(`/${AGENT_CARD_PATH}`, agentCardHandler({ agentCardProvider: requestHandler }));
app.use(jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication }));
```

These lines at its end start it, for a proxy that serves the address in `AGENT` over HTTPS:

```javascript
// Express also calls this if another program has the port.
app.listen(3000, '127.0.0.1', error => {
  if (error) throw error;
  console.log('Selling at the port 3000');
});
```

```sh
node --env-file=network.env seller.mjs
```

- **Restarts.** This agent forgets its tasks when it stops. For real work, give it one of the
  [persistent stores](https://github.com/a2aproject/a2a-js/blob/main/docs/persistent-stores.md) of the
  package. A payment names its task, so the buyer can send it again after a restart.
  `acceptUsedPayments` then lets it count, although the facilitator has seen it before.
- **Failures.** If the work fails after a payment, the task must stay open. An error that leaves `execute` ends the task, and then
  the buyer has paid for nothing. [Give the money back](OFFICIAL_X402_SERVER.md#give-money-back) if you can never deliver.

## The agent that buys

Save this as `buyer.mjs`, with the same address in `AGENT`.

```js
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Message } from '@a2a-js/sdk';
import { ClientFactory, ServiceParameters, withA2AExtensions } from '@a2a-js/sdk/client';
import { x402Client } from '@x402/core/client';
import { ExactZenonScheme } from 'zenon-x402-poc/exact/client';
import { readPurchases } from 'zenon-x402-poc/purchases';
import { openZenonWallet } from 'zenon-x402-poc/wallet';

const AGENT = 'https://agent.example';
const network = 'zenon:testnet', asset = 'zts1znnxxxxxxxxxxxxx9z4ulx';
const wallet = openZenonWallet({ limits: { [asset]: { payment: '100000', day: '1000000' } } });
const payer = new x402Client()
  .setSpendControls({ allowedAssets: [{ network, asset }] })
  .register(network, new ExactZenonScheme(wallet));

const seller = await new ClientFactory().createFromUrl(AGENT);
const serviceParameters = ServiceParameters.create(withA2AExtensions('https://github.com/google-a2a/a2a-x402/v0.1'));
const say = (text, { id: taskId, contextId } = {}, metadata) => seller.sendMessage({
  message: Message.fromJSON({ messageId: randomUUID(), taskId, contextId, role: 'ROLE_USER', parts: [{ text }], metadata }),
}, { serviceParameters });

// A payment names its task. If this program has stopped after one, it goes on with that task and does not pay again.
const tasks = `${AGENT}/tasks/`;
const open = readPurchases().find(({ outcome, url, refund }) => outcome === 'open' && url.startsWith(tasks) && refund === undefined);
let task = open === undefined ? await say('Zenon') : await seller.getTask({ id: open.url.slice(tasks.length) });
let answer = task.status.message?.metadata ?? {}, payment = task.history.map(({ metadata }) => metadata?.['x402.payment.payload']).findLast(Boolean);

const offer = answer['x402.payment.required'];
if (offer !== undefined) {
  // Otherwise this agent could use the payment to get something from another seller.
  if (new URL(offer.resource.url).origin !== new URL(AGENT).origin) throw new Error(`The offer is for ${offer.resource.url}`);
  payment = await payer.createPaymentPayload(offer);
  for (let tries = 1; ; tries += 1) {
    task = await say('Here is the payment.', task, { 'x402.payment.status': 'payment-submitted', 'x402.payment.payload': payment }).catch(async error => {
      // The seller may just have finished with this payment, from before a stop of this program. Nobody can write to such a task any more.
      const finished = await seller.getTask({ id: task.id });
      if (finished.artifacts.length === 0) throw error;
      return finished;
    });
    answer = task.status.message?.metadata ?? {};
    // The network needs more time, or the work of the seller has failed. The same payment is good for both.
    if (!['settlement_pending', 'work_failed'].includes(answer['x402.payment.required']?.error) || tries === 100) break;
    await sleep(3_000);
  }
}
const [receipt] = answer['x402.payment.receipts'] ?? [];
await wallet.finish(payment, receipt);
if (task.artifacts.length === 0) throw new Error(`No report for the task ${task.id}: ${task.status.message.parts[0].content.value}`);
console.log(answer['x402.payment.status'], task.artifacts[0].parts[0].content.value);
```

The wallet and its limits are those of the [page for buyers](OFFICIAL_X402_CLIENT.md). The words of
a test wallet belong into `ZENON_MNEMONIC`. If the connection breaks after the payment, or this program stops, start it again. It asks
for the same task, and the report may be in it already. If the seller has forgotten the task, it stops with the error of the seller, and
never pays twice. When the seller has sent the money back and your wallet has received it, the next start begins a new task.

```sh
node --env-file=network.env buyer.mjs
```

## Try it without coins

A [practice network](PRACTICE_NETWORK.md) is a Zenon network on your computer, with a wallet that has coins already. It also
adds HTTPS to the agent that sells. Write `https://127.0.0.1:8443` into `AGENT` of both programs. This starts the network:

```sh
node node_modules/zenon-x402-poc/examples/practice-network.mjs practice 3000
```

Take the address after `ZENON_PAY_TO` in `practice/.env` for `payTo`. Start the agent that sells in a second terminal, and
the one that buys in a third:

```sh
cd practice
node --env-file=.env ../seller.mjs
```

```sh
cd practice
node --env-file=.env ../buyer.mjs
```
