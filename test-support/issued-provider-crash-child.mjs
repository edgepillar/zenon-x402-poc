// Runs a funded provider and kills its own process in the middle of a request.
// The request has passed its durable fence and its result is not stored yet.
import { ServiceCreditSqliteStore } from '../src/service-credit-sqlite-store.js';

const prototype = ServiceCreditSqliteStore.prototype;
const { value: complete, ...attributes } = Object.getOwnPropertyDescriptor(prototype, 'completeDurableExecution');
let armed = false;
Object.defineProperty(prototype, 'completeDurableExecution', {
  ...attributes,
  value: function completeDurableExecution(options) {
    if (armed) process.kill(process.pid, 'SIGKILL');
    return Reflect.apply(complete, this, [options]);
  },
});

// The provider captures the store methods when it loads, so import it last.
const {
  createProvider, createServiceClient, fundProvider, providerProfile, readTls, serviceAuthorization,
} = await import('./issued-provider-native-fixture.mjs');
const [directory, port, keyPath, certPath] = process.argv.slice(2);
const profile = providerProfile(directory, Number(port)), tls = readTls({ keyPath, certPath });
const { application } = createProvider(profile, tls);
await application.start();
const { grantId } = await fundProvider(application, profile, Number(port), tls.cert);
const [finished, interrupted, next] = ['finished', 'interrupted', 'next'].map(id => serviceAuthorization(grantId, id));
const send = createServiceClient(Number(port), tls.cert);
const { body } = await send(finished);
process.stdout.write(JSON.stringify({ profile, grantId, finished: { authorization: finished, body }, interrupted, next }));
armed = true;
await send(interrupted);
