// Offline DATA only. Prepare the challenge, unsigned fixture, independently
// pinned synthetic payment or read-only grant lookup.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { canonicalJson, sha256Hex } from '../src/canonical.js';
import { createServiceCreditCapabilitySigningBytes, deriveServiceCreditCapabilityCommitment } from '../src/service-credit-capability.js';
import { deriveServiceCreditResourceBinding } from '../src/service-credit-activation.js';
import { encodeB64Json } from '../src/x402-wire.js';
import { captureApiCreditPurchaseExpectation } from '../src/api-credit-purchase-expectation.js';
import { captureApiCreditOriginalGrantPayment } from '../src/api-credit-original-grant-query-profile.js';
import { captureApiCreditFundingOriginal } from '../src/api-credit-funding-inspection-profile.js';
import { captureFundingPostCheckpointData } from '../src/x402-original-payment-checkpoint-client.js';
import { captureZenonDynamicPlasmaFundingPostPreparationInput } from '../src/zenon/dynamic-plasma-funding-post-preparation-input.js';
import { assembleZenonDynamicPlasmaOriginalFundingDataV2 } from '../src/zenon/dynamic-plasma-original-funding-data.js';
import { captureNonDpFusedResourcePolicy } from '../src/zenon/non-dp-fused-resource-policy.js';
import { createNonDpObservedUserSendReadAdapter } from '../src/zenon/non-dp-observed-user-send-read-adapter.js';
import { createDynamicPlasmaJsonRpcReadTransport, decodeZenonUserSendHashCores } from '../src/zenon/dynamic-plasma-json-rpc-read-transport.js';
import { createZenonUserSendObservationInput } from '../src/zenon/transaction-planner.js';
import { captureServiceCreditOriginalFundingGrantQuery } from '../src/service-credit-original-funding-grant.js';
import { createFixedZenonFundingPolicy } from '../src/service-credit-zenon-fixed-funding-policy.js';
import { captureZenonFundingResourceConfiguration, deriveZenonFundingObserverTarget } from '../src/service-credit-zenon-funding-evidence.js';
import { createZenonFundingProviderAttestationSigningBytes,
  projectStoredZenonFundingAuthorityProfile } from '../src/service-credit-zenon-funding-provider-attestation.js';

function fundingInput({ funding, expectedAddress }, holderId, resourceUrl, paymentRequired, paymentRequiredHeader) {
  const { originalRequest, compiledSporkIds, policy, runtimeContextDigest } = funding;
  const { maxFusedPlasma } = captureNonDpFusedResourcePolicy(policy);
  if (expectedAddress !== holderId) throw new TypeError();
  const readInput = {
    observedUserSendReadVersion: 3, phase: 'UNSIGNED', payerAddress: expectedAddress,
    paymentRequired, accepted: paymentRequired.accepts[0], compiledSporkIds, policy, runtimeContextDigest,
  };
  const original = captureZenonDynamicPlasmaFundingPostPreparationInput({
    originalRequest, plannerContext: { plannerContextVersion: 7, readInput },
    challenge: { status: 'PAYMENT_REQUIRED', resourceUrl, paymentRequired, paymentRequiredHeader },
  }, resourceUrl);
  return { original, maxFusedPlasma };
}

// One independent cursor per in-memory route. Only the three unsigned
// cycles are available. There is no provider route or transaction lookup.
function exchangeFor(rows) {
  let cursor = 0;
  return Object.freeze(async text => {
    const request = JSON.parse(text);
    const [method, params, result] = rows[cursor % rows.length];
    if (cursor >= rows.length * 3 || request.jsonrpc !== '2.0' || request.method !== method
        || canonicalJson(request.params) !== canonicalJson(params)) return '';
    cursor++;
    return canonicalJson({ jsonrpc: '2.0', id: request.id, result });
  });
}

async function prepareUnsignedBlock(candidate, original) {
  const { frontierMomentum, frontierAccountBlock, buyer } = candidate.observations;
  const { phase, paymentRequired, accepted, payerAddress, compiledSporkIds, policy, runtimeContextDigest }
    = original.plannerContext.readInput;
  const intent = { phase, paymentRequired, accepted, payerAddress, compiledSporkIds };
  const { quoteRequest } = createZenonUserSendObservationInput({ observationIntentVersion: 1, ...intent });
  const input = { nonDpReadInputVersion: 1, ...intent, policy, runtimeContextDigest, publicKey: candidate.expectedPublicKey };
  const momentum = ['ledger.getFrontierMomentum', [], frontierMomentum];
  const frontier = ['ledger.getFrontierAccountBlock', [payerAddress], frontierAccountBlock];
  const cycle = [momentum, ['ledger.getMomentumsByHeight', [2, 1], buyer.heightTwo],
    ['embedded.spork.getAll', [0, 128], buyer.sporks],
    ['embedded.plasma.getRequiredPoWForAccountBlock', [quoteRequest], buyer.plasma], momentum];
  const transport = () => createDynamicPlasmaJsonRpcReadTransport({ exchange: exchangeFor(cycle) });
  const reader = createNonDpObservedUserSendReadAdapter(Object.freeze({
    transports: Object.freeze([transport(), transport()]),
    accountExchange: exchangeFor([frontier, ['ledger.getAccountInfoByAddress', [payerAddress], buyer.accountInfo], frontier]),
    requireCurrent() {},
  }));
  const plan = await reader.quote(input);
  const { accountBlock } = await reader.assemble(input, plan);
  const checked = await reader.validateUnsigned(input, plan, accountBlock);
  const { stage, cycles, reads, active, held } = reader.inspect();
  if (stage !== 'VALIDATED' || cycles !== 3 || active || held || canonicalJson(reads) !== '[15,15,9]'
      || checked.accountBlock !== accountBlock || accountBlock.signature !== '') throw new TypeError();
  return { originalUnsignedBlock: accountBlock, authority: checked.authority, keyAddressBinding: checked.keyAddressBinding,
    chainAuthentication: checked.chainAuthentication, signingAuthorization: checked.signingAuthorization };
}

function prepareOriginalPayment(candidate, holderId, resourceUrl, paymentRequiredHeader, { original, maxFusedPlasma }) {
  const { originalUnsignedBlock, accountBlock, expectedAddress, expectedPublicKey, expectedPins } = candidate;
  // Only the fixed fusion-only shape used by the clean scenario. Never
  // repair either retained block or infer the unsigned one from the other.
  for (const block of [originalUnsignedBlock, accountBlock]) {
    if (block.difficulty !== 0 || block.nonce !== '0000000000000000'
        || block.fusedPlasma < 1 || block.fusedPlasma > maxFusedPlasma
        || block.address !== expectedAddress || block.publicKey !== expectedPublicKey) throw new TypeError();
  }
  const packet = assembleZenonDynamicPlasmaOriginalFundingDataV2(
    original, { originalUnsignedBlock, accountBlock }, resourceUrl,
  );
  if (canonicalJson(packet.expectedPins) !== canonicalJson(expectedPins)) throw new TypeError();
  const payment = { resourceUrl, serializedCheckpoint: packet.serializedCheckpoint, expectedPins };
  const checked = captureApiCreditFundingOriginal(payment);
  if (checked.holderId !== holderId || checked.checkpoint.originalBytes.paymentRequirements !== paymentRequiredHeader) {
    throw new TypeError();
  }
  return { originalPayment: canonicalJson(payment), authority: packet.authority, signatureValidation: packet.signatureValidation };
}

function prepareGrantQuery(lookup, funding, paymentRequiredHeader) {
  const { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId } = lookup;
  if (typeof originalPayment !== 'string' || Buffer.byteLength(originalPayment) > 65536) throw new TypeError();
  const payment = JSON.parse(originalPayment);
  if (canonicalJson(payment) !== originalPayment || payment.resourceUrl !== funding.resourceUrl
      || canonicalJson(payment.expectedPins) !== canonicalJson(expectedPins)) throw new TypeError();
  const { payload } = captureFundingPostCheckpointData(payment);
  if (payload.transaction.publicKey !== expectedPublicKey) throw new TypeError();

  const transactionHash = expectedPins.binding.paymentHash;
  const { transactionId, network, asset, amount, payee, offerId, offerVersion, capabilityCommitment,
    paymentResourceDigest, paymentRequirementDigest, paymentIntentDigest, grantFundingCommitment,
  } = deriveZenonFundingObserverTarget({ ...funding, payer: expectedAddress, transactionHash });
  const checked = captureApiCreditOriginalGrantPayment(payment, {
    transactionId, network, chainProfile: funding.authorityProfile.chainProfile, asset, amount, payee,
    offerId, offerVersion, holderId: expectedAddress, capabilityCommitment, paymentResourceDigest,
    paymentRequirementDigest, paymentIntentDigest, grantFundingCommitment,
  });
  if (checked.paymentRequirements !== paymentRequiredHeader || checked.paymentHash !== transactionHash) {
    throw new TypeError();
  }
  const { grant, request } = captureServiceCreditOriginalFundingGrantQuery({
    queryVersion: 1, requestId, originalFunding: checked.identity,
  });
  return { originalFunding: canonicalJson(checked.identity), grant, request };
}

// The private DATA owner sends either the reviewed lookup or all originals.
// Do not take keys, proof material, a replay or arbitrary message bytes.
function capabilityMessages(requests) {
  if (!Array.isArray(requests) || ![1, 100].includes(requests.length)) throw new TypeError();
  const lookup = requests.length === 1;
  const grant = requests[0].grantId;
  const ids = new Set();
  return requests.map(request => {
    if (request.grantId !== grant || ids.has(request.requestId)
        || request.selectedContentType !== 'application/json') throw new TypeError();
    ids.add(request.requestId);
    if (lookup) {
      if (!/^funding_lookup_[0-9a-f]{64}$/u.test(grant) || request.method !== 'GET'
          || request.routeId !== 'original-funding-grant-read-v1' || request.maxCostUnits !== 1) throw new TypeError();
    } else if (!/^grant_[0-9a-f]{64}$/u.test(grant) || request.method !== 'POST'
        || request.routeId !== 'service-credit.execute.v1'
        || request.canonicalBodyDigest !== 'sha256:' + sha256Hex('')) throw new TypeError();
    return createServiceCreditCapabilitySigningBytes(request).toString('base64');
  });
}

// Use the ordinary DATA decoders against the exact future task paths. No
// signed block, grant, private binary frame or existing store is needed.
async function checkTaskProfiles(text) {
  const lines = text.split('\n');
  if (lines.length !== 3 || lines[2] !== '') throw new TypeError();
  const { decodeNonDpApiCreditOperatorBootstrap } = await import('../src/api-credit-operator-bootstrap.js');
  const { decodeIssuedProviderOperatorBootstrap, readIssuedProviderOperatorBootstrap } =
    await import('../src/issued-provider-operator-bootstrap.js');
  const { requireLinuxCleanRunLimits } = await import('./api-credit-linux-provider-contract.mjs');
  const buyer = decodeNonDpApiCreditOperatorBootstrap(lines[0]);
  try {
    const provider = decodeIssuedProviderOperatorBootstrap(lines[1]);
    if (provider.providerBootstrapVersion !== 3 || provider.applicationMode !== 'FRESH') throw new TypeError();
    requireLinuxCleanRunLimits(JSON.parse(lines[0]), readIssuedProviderOperatorBootstrap(provider));
  } finally {
    buyer.release();
  }
}

function fundingUrl(httpsPort) {
  if (!Number.isInteger(httpsPort) || httpsPort < 1024 || httpsPort > 65535) throw new TypeError();
  return 'https://127.0.0.1:' + httpsPort + '/funding';
}

// Only public DATA from a new template. Match the declared payer bytes using
// the same user-address layout as dynamic-plasma-user-send-key-binding.js.
function publicIdentities(text) {
  const { address, publicKey, capabilityPublicKey, authorityRecord, toAddress, tokenStandard,
    resourceId, httpsPort } = JSON.parse(text);
  const fields = { address, publicKey, capabilityPublicKey, authorityRecord, toAddress, tokenStandard };
  if (httpsPort !== undefined || resourceId !== undefined) {
    if (typeof resourceId !== 'string' || !Number.isInteger(httpsPort)) throw new TypeError();
    Object.assign(fields, { resourceId, httpsPort });
  }
  if (canonicalJson(fields) + '\n' !== text || typeof publicKey !== 'string' || address === toAddress
      || typeof authorityRecord !== 'string') throw new TypeError();
  const payer = Buffer.from(publicKey, 'base64');
  if (payer.length !== 32 || payer.toString('base64') !== publicKey) throw new TypeError();
  const core = decodeZenonUserSendHashCores({ address, toAddress, tokenStandard });
  const digest = createHash('sha3-256').update(payer).digest();
  if (!Buffer.from(core.address).equals(Buffer.concat([Buffer.from([0]), digest.subarray(0, 19)]))) {
    throw new TypeError();
  }
  const capabilityCommitment = deriveServiceCreditCapabilityCommitment({ publicKey: capabilityPublicKey });
  const recordDigest = 'sha256:' + sha256Hex('zenon-x402:funding-provider-attestation-authority-v1\0' + authorityRecord);
  projectStoredZenonFundingAuthorityProfile(authorityRecord, recordDigest);
  const observer = JSON.parse(authorityRecord).publicKey;
  if (new Set([payer.toString('base64url'), capabilityPublicKey, observer]).size !== 3) throw new TypeError();
  const result = { capabilityCommitment, recordDigest };
  if (httpsPort !== undefined) {
    result.resourceBinding = deriveServiceCreditResourceBinding({ resourceId, resourceUrl: fundingUrl(httpsPort) });
  }
  return result;
}

async function prepare() {
  const mode = process.argv[2];
  if (process.stdout.isTTY || (process.argv.length !== 2
      && (process.argv.length !== 3 || !['--grant-query', '--original-payment', '--unsigned-block',
        '--capability-messages', '--observer-message', '--task-profiles', '--provider-observations',
        '--public-identities'].includes(mode)))) {
    throw new TypeError();
  }
  const limit = mode === '--provider-observations' ? 2 * 1024 * 1024
    : mode === '--task-profiles' ? 2 * (262144 + 1) : mode ? 524288 : 131072;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > limit) throw new RangeError();
    chunks.push(chunk);
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, bytes));
  if (mode === '--public-identities') {
    process.stdout.write(canonicalJson(publicIdentities(text)) + '\n');
    return;
  }
  if (mode === '--provider-observations') {
    if (!text.endsWith('\n')) throw new TypeError();
    const { checkUnsignedProviderObservations } = await import('./api-credit-linux-rpc-fixture.mjs');
    await checkUnsignedProviderObservations(text.slice(0, -1));
    process.stdout.write('CLEAN_PROVIDER_OBSERVATIONS_MATCHED\n');
    return;
  }
  if (mode === '--task-profiles') {
    await checkTaskProfiles(text);
    process.stdout.write('CLEAN_TASK_PROFILES_MATCHED\n');
    return;
  }
  if (mode === '--capability-messages' || mode === '--observer-message') {
    const input = JSON.parse(text);
    if (canonicalJson(input) + '\n' !== text) throw new TypeError();
    const messages = mode === '--capability-messages' ? capabilityMessages(input)
      : createZenonFundingProviderAttestationSigningBytes(input).toString('base64');
    process.stdout.write(canonicalJson(messages) + '\n');
    return;
  }
  const { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation, lookup, candidate } = JSON.parse(text);
  const input = { httpsPort, offer, selection, terms, authorityRecord, purchaseExpectation };
  if (mode === '--grant-query') {
    const { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId } = lookup;
    input.lookup = { originalPayment, expectedPins, expectedAddress, expectedPublicKey, requestId };
  } else if (mode === '--original-payment' || mode === '--unsigned-block') {
    const { funding, expectedAddress, expectedPublicKey } = candidate;
    const { originalRequest, compiledSporkIds, policy, runtimeContextDigest } = funding;
    input.candidate = { expectedAddress, expectedPublicKey,
      funding: { originalRequest, compiledSporkIds, policy, runtimeContextDigest } };
    if (mode === '--unsigned-block') {
      const { frontierMomentum, frontierAccountBlock, buyer } = candidate.observations;
      const { heightTwo, sporks, plasma, accountInfo } = buyer;
      input.candidate.observations = { frontierMomentum, frontierAccountBlock, buyer: { heightTwo, sporks, plasma, accountInfo } };
    } else {
      const { originalUnsignedBlock, accountBlock, expectedPins } = candidate;
      Object.assign(input.candidate, { originalUnsignedBlock, accountBlock, expectedPins });
    }
  }
  if (text !== canonicalJson(input) + '\n') throw new TypeError();
  const resourceUrl = fundingUrl(httpsPort);

  // Compare the record to the buyer's selected digest without importing a key.
  const authorityProfile = projectStoredZenonFundingAuthorityProfile(
    authorityRecord, purchaseExpectation.authorityProfile.recordDigest,
  );
  const purchaseExpectationJson = canonicalJson(purchaseExpectation);
  if (purchaseExpectationJson !== canonicalJson({
    purchaseExpectationVersion: 1, offer, selection, terms, authorityProfile,
  })) throw new TypeError();
  const { challenge } = captureZenonFundingResourceConfiguration({
    offer, selection, resourceUrl, authorityProfile,
    deriveFundingTerms: createFixedZenonFundingPolicy({ offer, selection, terms }),
  });
  // The buyer checkpoint retains the exact wire bytes. The provider separately
  // canonicalizes its own intake frame. Never substitute that frame here.
  const paymentRequiredHeader = encodeB64Json(challenge.paymentRequired, { maxEncodedBytes: 5464 });
  captureApiCreditPurchaseExpectation(purchaseExpectationJson, paymentRequiredHeader, resourceUrl);
  let result;
  if (mode === '--original-payment' || mode === '--unsigned-block') {
    const captured = fundingInput(candidate, selection.holderId, resourceUrl, challenge.paymentRequired, paymentRequiredHeader);
    result = mode === '--unsigned-block' ? await prepareUnsignedBlock(candidate, captured.original)
      : prepareOriginalPayment(candidate, selection.holderId, resourceUrl, paymentRequiredHeader, captured);
  } else if (mode === '--grant-query') {
    result = prepareGrantQuery(lookup, { offer, challenge, authorityProfile, resourceUrl }, paymentRequiredHeader);
  } else {
    result = { paymentRequiredHeader, purchaseExpectationJson };
  }
  process.stdout.write(canonicalJson(result) + '\n');
}

try {
  await prepare();
} catch {
  process.stderr.write('CLEAN_PURCHASE_PREPARATION_REFUSED\n');
  process.exitCode = 1;
}
