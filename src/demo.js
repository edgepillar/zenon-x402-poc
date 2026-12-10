import { createMockResourceFetch } from './resource-server.js';
import { MockExactZenonClient, MockExactZenonFacilitator } from './mock-payment.js';
import { paidFetch } from './buyer.js';
import { buildRequirement } from './config.js';

const facilitator = new MockExactZenonFacilitator();
const requirement = await buildRequirement('mock');
const app = createMockResourceFetch({ facilitator, requirement });
const buyer = new MockExactZenonClient();
const result = await paidFetch(app.url, buyer, app.fetch);
const body = await result.response.json();
console.log('HTTP:', result.response.status);
console.log('Payment requirements:', result.paymentRequired.accepts[0]);
console.log('Settlement:', result.settlement);
console.log('Resource:', body);
