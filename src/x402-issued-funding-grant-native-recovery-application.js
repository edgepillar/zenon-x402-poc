// Explicit recorded restore on one shared listener. The native application
// test runs it in a new process after a completed grant.
// No funding SDK server is constructed or imported by this entry.
import { types } from 'node:util';
import { hrtime } from 'node:process';
import { setTimeout, clearTimeout } from 'node:timers';
import { restoreIssuedFundingGrantApplicationCore } from './x402-issued-funding-grant-application-core.js';
import { restoreIssuedFundingGrantRecordedBackend,captureIssuedFundingGrantRecoveryExpectation } from './x402-issued-funding-grant-recovery.js';
import { createIssuedOriginalGrantAdmissionOwner } from './issued-original-grant-admission-owner.js';
import { createIssuedFundingGrantActivationOwner } from './issued-funding-grant-activation-owner.js';
import { createIssuedFundingGrantNativeActivationPreparation } from './x402-issued-funding-grant-native-activation.js';
import { createServiceCreditBoundedHttpsIngressOwnerForIssuedFundingGrant } from './service-credit-bounded-https-ingress-owner.js';
import { createDurableServiceCreditHttpSession } from './service-credit-durable-http-session.js';
import { createOriginalFundingGrantNativeHttpDownstream } from './service-credit-original-grant-native-http-downstream.js';
import { ZenonFundingIntakeSqliteStore } from './service-credit-zenon-funding-intake-sqlite-store.js';
import { ServiceCreditSqliteStore } from './service-credit-sqlite-store.js';
import { createServiceCreditBoundedNodeHttpsServerFactory } from './service-credit-bounded-node-https-server-factory.js';
import { resolveInterruptedIssuedReceipts } from './issued-provider-interrupted-executions.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,A=Reflect.apply;
const INTAKE=ZenonFundingIntakeSqliteStore.prototype,SERVICE=ServiceCreditSqliteStore.prototype;
const GET=D(SERVICE,'getGrant').value;
const BOUND_SNAPSHOT=D(INTAKE,'readBoundOfficialSnapshot').value;
const ORIGINAL=D(SERVICE,'readOriginalFundingGrant').value;
const OFFER=D(SERVICE,'getOffer').value,EXECUTIONS=D(SERVICE,'getDurableExecutionSnapshot').value,RESOLVE=D(SERVICE,'resolveInterruptedDurableExecutions').value;
const CLOCK=hrtime.bigint,SCHEDULE=setTimeout,CANCEL=clearTimeout;
function exact(value,keys){
  if(value===null||typeof value!=='object'||types.isProxy(value)||Object.getPrototypeOf(value)!==Object.prototype||Reflect.ownKeys(value).length!==keys.length)
    throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_RECOVERY_CONFIGURATION');
  const out={};for(const key of keys){const d=D(value,key);if(!d?.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_RECOVERY_CONFIGURATION');out[key]=d.value;}return out;
}
function brand(value,prototype,name,method){
  if(value===null||typeof value!=='object'||types.isProxy(value)||Object.getPrototypeOf(value)!==prototype
      ||Object.hasOwn(value,name)||D(prototype,name)?.value!==method)throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_STORE');
}
function readBoundSnapshot(store) {
  brand(store, INTAKE, 'readBoundOfficialSnapshot', BOUND_SNAPSHOT);
  return A(BOUND_SNAPSHOT, store, []);
}
/** Fixed native factories only. Explicit pinned history restore. Both SQL stores are borrowed. The operator can
 * activate a settled payment that has no grant yet, with the same evidence as before the restart. Never reopen,
 * replace or force-close a held owner. */
export async function restoreIssuedFundingGrantNativeApplication(options){
  if(arguments.length!==1)throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_RECOVERY_CONFIGURATION');
  const c=exact(options,['funding','service','transport','recovery']);
  const recovery=captureIssuedFundingGrantRecoveryExpectation(c.recovery),f=exact(c.funding,['intake','official','maxIntakeAttempts','closeBudgetMs']);
  const i=exact(f.intake,['store','serviceCreditStore','authorityRecord','deriveFundingTerms','now','observerRoot','observerCatchUp','selection','resourceUrl']);
  const selection=F(exact(i.selection,['offerId','offerVersion','holderId','capabilityCommitment']));
  const official=F(exact(f.official,['localFacilitator','validateChallenge','reconcilePendingSettlement','maxPendingReconciliations']));
  const funding=F({...f,official,intake:F({...i,selection,observerCatchUp:F(exact(i.observerCatchUp,['maximumPageEntries','maximumBackfillSpan','maximumMembersPerMomentum']))})});
  const t=exact(c.transport,['origin','generation','limits','bind','tlsMaterial']),s=exact(c.service,['store','execute','selectedDurationMs']);
  const bind=F(exact(t.bind,['host','port','exclusive'])),tlsMaterial=F(exact(t.tlsMaterial,['key','cert']));
  // The two owners read a cancellation result differently. The HTTPS ingress
  // accepts only true. The durable execution owner accepts only undefined.
  const schedule=F((callback,delay)=>SCHEDULE(callback,delay));
  const cancelIngress=F(token=>{CANCEL(token);return true;}),cancelExecution=F(token=>{CANCEL(token);});
  // Material is copied by the real factory only when the owned start enters
  // server construction. A refused core constructor acquires no TLS copy.
  const nativeServerFactory=F((settings,callbacks)=>createServiceCreditBoundedNodeHttpsServerFactory(F({bind,tlsMaterial}))(settings,callbacks));
  const transport=F({origin:t.origin,generation:t.generation,limits:t.limits,deadlineRuntime:F({schedule,cancel:cancelIngress}),httpsServerFactory:nativeServerFactory});
  const service=F({...s,deadlineRuntime:F({monotonicNowNs:F(()=>A(CLOCK,hrtime,[])),schedule,cancel:cancelExecution})});
  const readBoundOfficialSnapshot=F(()=>readBoundSnapshot(i.store));
  const root=await restoreIssuedFundingGrantApplicationCore(F({funding,service,transport,recovery}),F({
    createFunding:F(async c=>{
      const i=c.funding.intake;
      // Capture ONLY the fixed store's reader. No CAS, intake, issuer, SDK,
      // continuation, observer opener or borrowed-store closer is retained.
      return restoreIssuedFundingGrantRecordedBackend(F({expectation:c.recovery,serviceSelection:i.selection,
        resourceUrl:i.resourceUrl,maximumPendingReconciliations:c.funding.official.maxPendingReconciliations,
        port:F({readBoundOfficialSnapshot})}));
    }),
    createIngress:F((c,route)=>createServiceCreditBoundedHttpsIngressOwnerForIssuedFundingGrant({...c,httpsServerFactory:nativeServerFactory},route)),
    createServiceSession:F(c=>createDurableServiceCreditHttpSession(c)),
    createQueryDownstream:F((store,route)=>createOriginalFundingGrantNativeHttpDownstream(store,route)),
    validateStores:F((intake,service)=>{brand(intake,INTAKE,'readBoundOfficialSnapshot',BOUND_SNAPSHOT);brand(service,SERVICE,'getGrant',GET);brand(service,SERVICE,'readOriginalFundingGrant',ORIGINAL);}),
    loadBound:F(store=>readBoundSnapshot(store).rows),
    readCommittedGrant:F((store,id)=>{brand(store,SERVICE,'getGrant',GET);return A(GET,store,[id]);}),
  }));
  let admission,activation;
  try{
    admission=createIssuedOriginalGrantAdmissionOwner(F({expectation:recovery,selection,resourceUrl:i.resourceUrl,maximumPendingReconciliations:official.maxPendingReconciliations,
      port:F({providerSnapshot:root.snapshot,providerClose:root.close,readBoundOfficialSnapshot,
        readOriginalFundingGrant:F(identity=>{brand(s.store,SERVICE,'readOriginalFundingGrant',ORIGINAL);return A(ORIGINAL,s.store,[identity]);}),
        admitCommittedServiceGrant:root.admitCommittedServiceGrant,
        admitCommittedServiceGrantResults:F(id=>root.admitCommittedServiceGrant(id,'RECORDED_RESULT_ONLY'))})}));
    const preparation=createIssuedFundingGrantNativeActivationPreparation(F({intakeStore:i.store,serviceStore:s.store,
      authorityRecord:i.authorityRecord,deriveFundingTerms:i.deriveFundingTerms,now:i.now}));
    activation=createIssuedFundingGrantActivationOwner(F({selection,resourceUrl:i.resourceUrl,port:F({providerSnapshot:root.snapshot,
      providerClose:admission.close,...preparation,admitCommittedServiceGrant:root.admitCommittedServiceGrant})}));}
  catch{try{await root.close();}catch{throw new TypeError('ISSUED_ORIGINAL_GRANT_ADMISSION_CLOSE_HELD');}throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_RECOVERY_CONFIGURATION');}
  // An earlier process may have stopped between the fence and the completion of
  // a request. Resolve it before admission, when no request of this process can
  // be active. An uncertain write holds the provider like any other operation.
  const resolveInterruptedExecutions=F(function resolveInterruptedExecutions(){
    if(arguments.length!==0)throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_RECOVERY_CONFIGURATION');
    const view=root.snapshot();
    if(view.phase!=='OPEN'||view.uncertain||view.activeOperations!==0||view.serviceOpening||view.serviceAdmissionOpen)
      return F({status:'NOT_READY',authority:'NONE'});
    for(const [name,method] of [['getOffer',OFFER],['getDurableExecutionSnapshot',EXECUTIONS],['resolveInterruptedDurableExecutions',RESOLVE]])brand(s.store,SERVICE,name,method);
    return resolveInterruptedIssuedReceipts(F({
      costPolicyId:A(OFFER,s.store,[{offerId:selection.offerId,offerVersion:selection.offerVersion}]).costPolicyId,
      readExecutions:F(()=>A(EXECUTIONS,s.store,[])),resolveExecutions:F(input=>A(RESOLVE,s.store,[input]))}));
  });
  return F({...root,close:activation.close,activateOriginalCommittedFunding:activation.activateOriginalCommittedFunding,resolveInterruptedExecutions,admitCommittedServiceGrant:admission.admitCommittedServiceGrant,inspectOriginalCommittedServiceGrant:admission.inspectOriginalCommittedServiceGrant,admitOriginalCommittedServiceGrant:admission.admitOriginalCommittedServiceGrant,admitOriginalCommittedServiceGrantResults:admission.admitOriginalCommittedServiceGrantResults,
    snapshot:F(function snapshot(){if(arguments.length!==0)throw new TypeError('ISSUED_FUNDING_GRANT_NATIVE_RECOVERY_CONFIGURATION');return F({...root.snapshot(),originalGrantAdmission:admission.snapshot(),localActivation:activation.snapshot()});})});
}
