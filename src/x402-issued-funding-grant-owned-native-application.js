// Opens the actual stores and provider. The native application test runs the
// FRESH and RECORDED modes. JOURNAL and WITNESSED have no native run.
import { issuedProviderDatabasePaths, issuedProviderDatabasePathsOverlap } from './issued-provider-database-paths.js';
import { createIssuedProviderExecutionSetupOwner } from './issued-provider-execution-setup.js';
import { summarizeIssuedProviderExecutions } from './issued-provider-interrupted-executions.js';
import { admitRetainedIssuedProviderFundingResource } from './issued-provider-funding-resource-admission.js';
import { parseZenonFundingProviderAttestationAuthorityRecord } from './service-credit-zenon-funding-provider-attestation.js';
import { types } from 'node:util';
import { canonicalJson } from './canonical.js';
import { captureIssuedProviderOwnedConfiguration } from './issued-provider-owned-configuration.js';
import { admitRecordedIssuedProviderStore, createIssuedProviderStoreOwner } from './issued-provider-store-owner.js';
import { createIntakeStoreWithManagedObserver } from './service-credit-zenon-funding-intake.js';
import { ServiceCreditSqliteStore } from './service-credit-sqlite-store.js';
import {
  ZenonFundingIntakeSqliteStore,
  createZenonFundingIntakeOfficialCustodySqliteStore,
  createZenonFundingIntakeOfficialCustodySqliteStoreWithAllocator,
  openZenonFundingIntakeOfficialCustodySqliteStore,
} from './service-credit-zenon-funding-intake-sqlite-store.js';
import { createIssuedFundingGrantNativeApplication } from './x402-issued-funding-grant-native-application.js';
import { restoreIssuedFundingGrantNativeApplication } from './x402-issued-funding-grant-native-recovery-application.js';
import { restoreIssuedFundingGrantNativeJournalRecovery,restoreIssuedFundingGrantNativeWitnessedJournalRecovery } from './x402-issued-funding-grant-native-journal-recovery.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,A=Reflect.apply;
const SERVICE=ServiceCreditSqliteStore.prototype,INTAKE=ZenonFundingIntakeSqliteStore.prototype;
const CREATE=D(ServiceCreditSqliteStore,'create').value,OPEN=D(ServiceCreditSqliteStore,'openExisting').value;
const CREATE_OWNED = D(ServiceCreditSqliteStore, 'createWithAllocator').value;
const REGISTER=D(SERVICE,'registerOffer').value,LEDGER=D(SERVICE,'getDurableLedgerSnapshot').value,SCLOSE=D(SERVICE,'close').value,ICLOSE=D(INTAKE,'close').value;
const SNAPSHOT=D(SERVICE,'getDurableExecutionSnapshot').value,INITIALIZE=D(SERVICE,'initializeDurableExecution').value,LOAD=D(INTAKE,'loadBound').value;
const ACTIVE=new Set();
function fail(){throw new TypeError('ISSUED_PROVIDER_OWNED_NATIVE_APPLICATION');}
function brand(v,prototype,name,fn){if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==prototype||Object.hasOwn(v,name)||D(prototype,name)?.value!==fn)fail();}

/** Inert creation, explicit one-shot start. Fresh creates two NEW files and one
 * selected offer. Recorded modes check the original selection and execution
 * history before intake, then match any existing grant to its bound payment.
 * The canonical-path lease is process-local, not physical/cross-process fencing.
 * Journal, witness, observer and facilitator capabilities remain borrowed. */
export function createOwnedIssuedFundingGrantNativeApplication(configuration){
 if(arguments.length!==1)fail();
 return createOwner(configuration, null);
}

// Only the explicit new-store owner can supply the synchronous allocation
// capability. It never comes from a profile or a recorded recovery request.
export function createOwnedIssuedFundingGrantNativeApplicationWithAllocator(configuration, allocate, observer = null) {
 if (arguments.length !== 2 && arguments.length !== 3) fail();
 for (const fn of observer === null ? [allocate] : [allocate, observer]) {
   if (typeof fn !== 'function' || types.isProxy(fn) || types.isAsyncFunction(fn) || types.isGeneratorFunction(fn)) fail();
 }
 return createOwner(configuration, allocate, observer);
}

function createOwner(configuration, allocate, observer = null) {
 const lease=captureIssuedProviderOwnedConfiguration(configuration),c=lease.configuration;
 if (c.executionSetup === null || (allocate !== null && (c.applicationMode !== 'FRESH' || c.storageMode !== 'CREATE_NEW'))) {
   lease.release();
   fail();
 }
 const paths = issuedProviderDatabasePaths(c.serviceStore, c.intakeStore, c.funding.intake.observerRoot);
 if (paths === null) { lease.release(); fail(); }
 const frame={paths,service:null,executionSetup:null,intake:null,root:null,opening:null,claimed:false,released:false};
 let recordedGrant;
 const port=F({
  claim:F(()=>{if(frame.claimed||frame.released)fail();
   if(ACTIVE.size>=16||[...ACTIVE].some(other=>issuedProviderDatabasePathsOverlap(frame.paths,other.paths)))return 'REFUSED';
   ACTIVE.add(frame);frame.claimed=true;return 'CLAIMED';}),
  openServiceStore:F(()=>{
   if (!frame.claimed || frame.released || frame.service !== null) fail();
   const fresh = c.storageMode === 'CREATE_NEW';
   const method = allocate ? 'createWithAllocator' : fresh ? 'create' : 'openExisting';
   const factory = allocate ? CREATE_OWNED : fresh ? CREATE : OPEN;
   if (D(ServiceCreditSqliteStore, method)?.value !== factory) fail();
   const args = [c.serviceStore];
   if (allocate) args.push(path => allocate('service', path));
   frame.service = A(factory, ServiceCreditSqliteStore, args);
   brand(frame.service,SERVICE,'close',SCLOSE);
   if (c.storageMode === 'OPEN_EXISTING') {
    return admitRecordedIssuedProviderStore(frame.service, F({
     offer:c.offer, serviceSelection:c.funding.intake.selection,
     executionSetup:c.executionSetup, selectedDurationMs:c.service.selectedDurationMs,
    }), F(store => {
     brand(store,SERVICE,'getDurableLedgerSnapshot',LEDGER);
     // Carry only the immutable grant from this read across intake open.
     const snapshot = A(LEDGER,store,[]);
     const grants = snapshot.ledger.state.grants;
     recordedGrant = grants.length === 0 ? null : grants[0];
     return snapshot;
    }));
   }
   brand(frame.service,SERVICE,'registerOffer',REGISTER);
   if(canonicalJson(A(REGISTER,frame.service,[c.offer]))!==canonicalJson(c.offer))fail();
   brand(frame.service,SERVICE,'getDurableExecutionSnapshot',SNAPSHOT);brand(frame.service,SERVICE,'initializeDurableExecution',INITIALIZE);
   const read=F(()=>{brand(frame.service,SERVICE,'getDurableExecutionSnapshot',SNAPSHOT);return A(SNAPSHOT,frame.service,[]);});
   const initialize=F(input=>{brand(frame.service,SERVICE,'initializeDurableExecution',INITIALIZE);return A(INITIALIZE,frame.service,[input]);});
   frame.executionSetup=createIssuedProviderExecutionSetupOwner(c.executionSetup,c.storageMode,
    F({read,initialize}),
    F({costPolicyId:c.offer.costPolicyId,selectedDurationMs:c.service.selectedDurationMs}));
   if(frame.executionSetup.run().status!=='INITIALIZED')fail();
   return frame.service;
  }),
  openIntakeStore:F(()=>{if(!frame.claimed||frame.released||frame.service===null||frame.intake!==null)fail();
   if (observer) {
     frame.intake = createIntakeStoreWithManagedObserver(c.intakeStore, path => allocate('intake', path), observer);
   } else if (allocate) {
     frame.intake = createZenonFundingIntakeOfficialCustodySqliteStoreWithAllocator(
       c.intakeStore, path => allocate('intake', path),
     );
   } else {
     const open = c.storageMode === 'CREATE_NEW' ? createZenonFundingIntakeOfficialCustodySqliteStore
       : openZenonFundingIntakeOfficialCustodySqliteStore;
     frame.intake = open(c.intakeStore);
   }
   brand(frame.intake,INTAKE,'close',ICLOSE);return frame.intake;
  }),
  openProvider:F(async(service,intake)=>{
   if(service!==frame.service||intake!==frame.intake||frame.opening!==null||!frame.claimed||frame.released)fail();
   if(c.applicationMode!=='FRESH'){
    brand(intake,INTAKE,'loadBound',LOAD);
    const authority=parseZenonFundingProviderAttestationAuthorityRecord(c.funding.intake.authorityRecord);
    const readRows=F(()=>{brand(intake,INTAKE,'loadBound',LOAD);return A(LOAD,intake,[]);});
    const funding = c.funding.intake;
    admitRetainedIssuedProviderFundingResource(F({
     applicationMode: c.applicationMode, offer: c.offer, selection: funding.selection,
     resourceUrl: funding.resourceUrl, deriveFundingTerms: funding.deriveFundingTerms,
     authorityProfile: authority.authorityProfile,
    }), c.recovery, funding.authorityRecord, readRows, recordedGrant);
    recordedGrant = undefined;
   }
   const options=F({funding:F({...c.funding,intake:F({...c.funding.intake,store:intake,serviceCreditStore:service})}),service:F({...c.service,store:service}),transport:c.transport,
    ...(c.applicationMode==='FRESH'?{}:{recovery:c.recovery}),...(['JOURNAL','WITNESSED'].includes(c.applicationMode)?{observation:c.observation}:{})});
   frame.opening=c.applicationMode==='FRESH'?createIssuedFundingGrantNativeApplication(options):c.applicationMode==='RECORDED'?restoreIssuedFundingGrantNativeApplication(options)
    :c.applicationMode==='JOURNAL'?restoreIssuedFundingGrantNativeJournalRecovery(options):restoreIssuedFundingGrantNativeWitnessedJournalRecovery(options);
   frame.root=await frame.opening;return frame.root;
  }),
  inspectExecutions:F(store=>{if(store!==frame.service||!frame.claimed||frame.released)fail();
   brand(store,SERVICE,'getDurableExecutionSnapshot',SNAPSHOT);return summarizeIssuedProviderExecutions(A(SNAPSHOT,store,[]).executionState);}),
  closeIntakeStore:F(store=>{if(store!==frame.intake||!frame.claimed||frame.released)fail();brand(store,INTAKE,'close',ICLOSE);return A(ICLOSE,store,[]);}),
  closeServiceStore:F(store=>{if(store!==frame.service||!frame.claimed||frame.released)fail();brand(store,SERVICE,'close',SCLOSE);return A(SCLOSE,store,[]);}),
  release:F(()=>{if(frame.released)return;lease.release();
   if(frame.claimed&&!ACTIVE.delete(frame))fail();
   frame.claimed=false;frame.released=true;}),
 });
 try{return createIssuedProviderStoreOwner(F({methods:lease.methods,port}));}
 catch{lease.release();fail();}
}
