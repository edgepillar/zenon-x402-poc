// Synthetic inputs for the native test of the buyer command. The key and the
// chain are disposable test data. The command signs one real Zenon transaction,
// but it never leaves this computer.
import { createHash } from 'node:crypto';
import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { canonicalJson } from '../src/canonical.js';
import { SERVICE_CREDIT_HTTP_PATH, SERVICE_CREDIT_HTTP_ROUTE_ID } from '../src/service-credit-http.js';
import {
  parseZenonFundingProviderAttestationAuthorityRecord,
} from '../src/service-credit-zenon-funding-provider-attestation.js';
import {
  createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6,
} from '../src/service-credit-zenon-funding-post-v1-payer-recovery-sqlite-store.js';
import { restoreOriginalPaymentCheckpoint } from '../src/service-credit-pilot-original-payment-checkpoint.js';
import { decodeB64Json } from '../src/x402-wire.js';
import { PAYER_KEY, grantQuery, serviceAuthorization } from './issued-provider-native-fixture.mjs';
import { SPORKS } from './synthetic-zenon-node.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');

/**
 * A buyer for one offer of the test provider. It has a complete command profile
 * and an empty payment store, and it reads the chain at the given port. The
 * other members build the inputs of its commands.
 */
export function createBuyer({ directory, tls }, provider, paymentRequiredHeader, port) {
  const { resourceUrl, selection, terms, authorityRecord } = provider.funding, { requirement } = terms;
  const { network, asset, amount, payTo } = requirement, payer = selection.holderId;
  const [payments, budget] = ['buyer-payments', 'buyer-budget'].map(name => {
    const path = join(directory, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  });
  const { origin } = new URL(resourceUrl), serviceResourceUrl = `${origin}${SERVICE_CREDIT_HTTP_PATH}`;
  const transport = { requestDeadlineMs: 20_000, handshakeDeadlineMs: 10_000, closeGraceMs: 1_000 };
  const endpoint = path => ({
    route: { hostname: 'localhost', ipv4Address: '127.0.0.1', path }, timeoutMs: 10_000, closeGraceMs: 1_000,
  });
  const storeOptions = {
    databasePath: join(payments, 'payment.sqlite'),
    allowedRoot: payments,
    resourceUrl,
    custodyPolicy: { policyVersion: 1, serviceResourceUrl, maxRequests: 128 },
  };
  const profile = {
    operatorBootstrapVersion: 3,
    productProfileVersion: 3,
    paymentRequiredHeader,
    purchaseExpectationJson: canonicalJson({
      purchaseExpectationVersion: 1,
      offer: provider.offer,
      selection,
      terms,
      authorityProfile: parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord).authorityProfile,
    }),
    publicCaPem: tls.cert.toString('ascii'),
    loopbackRead: { profile: 'LOOPBACK_QUALIFICATION_V1', port },
    configuration: {
      storeOptions,
      fundingOptions: {
        readSessionOptions: {
          endpoints: [endpoint('/rpc/first'), endpoint('/rpc/second')], accountEndpoint: endpoint('/rpc/account'),
        },
        expectedPublicKey: PAYER_KEY.publicKey,
        expectedAddress: payer,
        deadlineMs: 30_000,
        fundingTransportOptions: { resourceUrl, maxRequestStarts: 1, ...transport },
      },
      serviceOptions: {
        assetInfo: { asset, decimals: 8, symbol: 'ZNN' },
        contextLimit: 16,
        transportOptions: { origin, maxRequestStarts: 128, maxConcurrentRequests: 1, ...transport },
        deadlineMs: 30_000,
      },
    },
    spendingFile: {
      storageProfile: {
        version: 1,
        mode: 'CREATE_NEW',
        databasePath: join(budget, 'budget.sqlite'),
        policy: {
          version: 1,
          policyId: 'budget.synthetic',
          accountId: payer,
          network,
          asset,
          recipients: [payTo],
          maxPayment: amount,
          maxDaily: amount,
          maxTotal: amount,
          maxRecords: 1,
        },
        storeId: 'budget.synthetic',
        ownerId: 'buyer.synthetic',
      },
      allowedRoot: budget,
      filePolicy: {
        expectedDevice: String(statSync(budget, { bigint: true }).dev), reservedBytes: '8192', maxDatabaseBytes: 1_048_576,
      },
    },
    spending: { paymentId: 'payment.synthetic' },
    limits: {
      maxCommands: 128, maxLineBytes: 262_144, maxInputBytes: 2_097_152, maxOutputBytes: 2_097_152, closeWaitMs: 1_000,
    },
  };
  // The command opens an existing payment store and never creates one.
  createZenonFundingPayerRecoveryOriginalPaymentSqliteStoreV6(storeOptions).close();

  const paymentRequired = decodeB64Json(paymentRequiredHeader), [accepted] = paymentRequired.accepts;
  const original = ({ serializedCheckpoint, candidatePins }) => (
    { resourceUrl, serializedCheckpoint, expectedPins: candidatePins }
  );
  function payment({ serializedCheckpoint, candidatePins }) {
    const { originalBytes } = restoreOriginalPaymentCheckpoint(serializedCheckpoint, candidatePins);
    return decodeB64Json(originalBytes.paymentPayload);
  }
  return {
    profile,
    key: PAYER_KEY.privateKey,
    payment,
    preparation: {
      challenge: { status: 'PAYMENT_REQUIRED', resourceUrl, paymentRequired, paymentRequiredHeader },
      originalRequest: {
        requestId: 'funding.synthetic',
        contextId: 'context.synthetic',
        requestBodyBase64: '',
        contextBase64: Buffer.from('synthetic context').toString('base64'),
      },
      plannerContext: {
        plannerContextVersion: 7,
        readInput: {
          observedUserSendReadVersion: 3,
          phase: 'UNSIGNED',
          payerAddress: payer,
          paymentRequired,
          accepted,
          compiledSporkIds: SPORKS,
          policy: { policyVersion: 1, maxFusedPlasma: 30_000, maxMomentumAdvances: 2 },
          runtimeContextDigest: `sha256:${sha256('synthetic runtime')}`,
        },
      },
    },
    /** The signed lookup that the buyer stores with its payment, before it sends anything. */
    grantQueryProfile(prepared) {
      const { query: { requestId, originalFunding }, digest, proof } = grantQuery(provider, payment(prepared));
      return canonicalJson({
        originalGrantQueryVersion: 1,
        originalPayment: original(prepared),
        originalFunding,
        query: { requestId, expectedQueryDigest: digest, proof },
        transport: { caBase64: tls.cert.toString('base64'), ...transport },
      });
    },
    handoff: (prepared, selectedGrantId) => (
      { originalPayment: original(prepared), selectedGrantId, paymentRequiredHeader }
    ),
    request: (grantId, requestId) => ({
      grantId,
      requestId,
      // The provider expects exactly this order of fields.
      originalRequestJson: JSON.stringify({
        modelVersion: 1,
        grantId,
        requestId,
        method: 'POST',
        routeId: SERVICE_CREDIT_HTTP_ROUTE_ID,
        canonicalBodyDigest: `sha256:${sha256('')}`,
        selectedContentType: 'application/json',
        maxCostUnits: 1,
      }),
      originalBodyBase64: '',
      serviceResourceUrl,
      authorizationHeader: serviceAuthorization(grantId, requestId),
    }),
  };
}
