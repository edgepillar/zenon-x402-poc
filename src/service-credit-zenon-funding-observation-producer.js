import { types as utilTypes } from 'node:util';
import { createZenonFundingObservationProducerCore } from './service-credit-zenon-funding-observation-producer-core.js';
import { ZenonFundingObserverSqliteStore } from './service-credit-zenon-funding-observer-sqlite-store.js';
import { parseZenonFundingProviderAttestationAuthorityRecord } from './service-credit-zenon-funding-provider-attestation.js';

const APPLY = Reflect.apply;
const KEYS = Reflect.ownKeys;
const DESCRIPTOR = Reflect.getOwnPropertyDescriptor;
const PROTOTYPE = Reflect.getPrototypeOf;
const FREEZE = Object.freeze;
const HAS_OWN = Object.hasOwn;
const IS_PROXY = utilTypes.isProxy;
const STORE_PROTOTYPE = ZenonFundingObserverSqliteStore.prototype;
const LOAD = STORE_PROTOTYPE.load;
const VERSION_LINEAGE = STORE_PROTOTYPE.admitMomentumVersionLineage;
const PLAN = STORE_PROTOTYPE.planBackfill;
const PAGE = STORE_PROTOTYPE.applyPage;
const INCLUSION = STORE_PROTOTYPE.applyInclusion;

function genuineStore(store) {
  if (store === null || typeof store !== 'object' || IS_PROXY(store)
      || PROTOTYPE(store) !== STORE_PROTOTYPE || KEYS(store).length !== 0) return false;
  for (const [name, method] of [
    ['load', LOAD],
    ['admitMomentumVersionLineage', VERSION_LINEAGE],
    ['planBackfill', PLAN],
    ['applyPage', PAGE],
    ['applyInclusion', INCLUSION],
  ]) {
    const descriptor = DESCRIPTOR(STORE_PROTOTYPE, name);
    if (!descriptor || !HAS_OWN(descriptor, 'value') || descriptor.value !== method) return false;
  }
  return true;
}

function captureNativeStore(store) {
  if (!genuineStore(store)) return null;
  return FREEZE({
    load() {
      if (!genuineStore(store)) throw new TypeError('STORE_RECOVERY_REQUIRED');
      return APPLY(LOAD, store, []);
    },
    admitMomentumVersionLineage(input) { return APPLY(VERSION_LINEAGE, store, [input]); },
    planBackfill(input) { return APPLY(PLAN, store, [input]); },
    applyPage(input) { return APPLY(PAGE, store, [input]); },
    applyInclusion(input) { return APPLY(INCLUSION, store, [input]); },
  });
}

function captureNativeInputs(store, authorityRecord) {
  const captured = captureNativeStore(store);
  if (captured === null || typeof authorityRecord !== 'string' || authorityRecord.length > 524288) {
    throw new TypeError('INVALID_CONFIGURATION');
  }
  return { store: captured, authority: parseZenonFundingProviderAttestationAuthorityRecord(authorityRecord) };
}

/** Admit observations through the fixed observer-store methods. The store remains borrowed. */
export function createZenonFundingObservationProducer(options) {
  return createZenonFundingObservationProducerCore(arguments.length === 1 ? options : undefined, captureNativeInputs);
}
