// A native test runs these roles with a synthetic node. No live network is claimed.
import { types } from 'node:util';
import { canonicalJson } from './canonical.js';
import { validatePaymentRequired,snapshotActiveUpfrontRequirement } from './x402-wire.js';
import { EVIDENCE_STATES,SettlementJournal } from './settlement-journal.js';
import { ExactZenonFacilitator,createZenonOriginalFundingChainObserver,isNodeFailure } from './zenon-payment.js';
import { captureIssuedProviderChainSelection } from './issued-provider-chain-selection.js';
import { createIssuedProviderSelectedJournalObserver } from './issued-provider-selected-journal-observer.js';
import { captureIssuedFundingPostServiceSelection } from './x402-issued-funding-post-application-binding.js';
import { isPublicTestnetDynamicPlasmaExecutionPolicy } from './zenon/operator-trusted-testnet-profile.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,A=Reflect.apply;
const JOURNAL=SettlementJournal.prototype,READ=D(JOURNAL,'getEntrySnapshot').value;
function fail(){throw new TypeError('ISSUED_PROVIDER_NATIVE_FUNDING_ROLES');}
function fields(v,names){if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==Object.prototype||Reflect.ownKeys(v).length!==names.length)fail();
 const out={};for(const k of names){const d=D(v,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))fail();Object.defineProperty(out,k,{value:d.value,enumerable:true});}return out;}
function brand(journal){if(journal===null||typeof journal!=='object'||types.isProxy(journal)||Object.getPrototypeOf(journal)!==JOURNAL
 ||Object.hasOwn(journal,'getEntrySnapshot')||D(JOURNAL,'getEntrySnapshot')?.value!==READ)fail();
 const mode=D(journal,'existingOnly');if(!mode||!Object.hasOwn(mode,'value')||mode.value!==true||mode.configurable||mode.writable||mode.enumerable)fail();}

/** The official core takes plain x402 results. The facilitator's own results
 * also carry journal fields and a hidden "then", and the core refuses both.
 * A failure of the node or an unknown error says nothing about the payment. */
export function projectFacilitatorVerification({isValid,payer,invalidReason}){
 if(isValid===true)return {isValid,payer};
 if(isNodeFailure(invalidReason)||!/^[a-z][a-z0-9_]{0,127}$/.test(invalidReason))fail();
 return {isValid:false,invalidReason};
}
/** A published payment stays pending until its observer has enough confirmations.
 * Without a certain publication outcome nobody may assume that it failed. */
export function projectFacilitatorSettlement({success,payer,transaction,network,errorReason,state}){
 if(success===true)return {success,payer,transaction,network,disposition:'SUCCEEDED',publicationStatus:'ACKNOWLEDGED'};
 const outcome=(reason,disposition,publicationStatus)=>({success:false,transaction,network,errorReason:reason,disposition,publicationStatus});
 if(errorReason==='payment_reconciliation_terminal'||state===EVIDENCE_STATES.SUBMISSION_OUTCOME_UNKNOWN)
  return outcome('settlement_outcome_unknown','UNKNOWN','UNKNOWN');
 if(state===EVIDENCE_STATES.SUBMISSION_ACKNOWLEDGED||state===EVIDENCE_STATES.MOMENTUM_INCLUDED)
  return outcome('settlement_pending','PENDING','ACKNOWLEDGED');
 return outcome(errorReason,'FAILED','NOT_ESTABLISHED');
}

/** The facilitator that a provider profile selects. Construction loads no SDK,
 * reads no journal and opens no connection. Each attempt has a connection of its
 * own, so a lost answer of the node ends only the attempt that waited for it. */
export function createIssuedProviderFacilitator({selected,serviceSelection,journal}){
 return new ExactZenonFacilitator({environment:selected.environment,operatorTrustedChainPolicy:selected.operatorTrustedChainPolicy,
  journal,rpcUrl:selected.boundRpcUrl,rpcTimeoutMs:selected.rpcTimeoutMs,separateConnections:true,
  ...(isPublicTestnetDynamicPlasmaExecutionPolicy(selected.operatorTrustedChainPolicy)?{expectedPayer:serviceSelection.holderId}:{})});
}

/** Fixed facilitator and separate ORIGINAL pending observer for
 * the existing owned provider's funding.official configuration. The operator
 * supplies one existingOnly actual SettlementJournal with its fixed constructor
 * descriptor; this adapter never
 * creates, opens, adopts or closes a journal. No fake facilitator or arbitrary
 * verifier/settlement callback can be supplied through this entry.
 *
 * The original first settlement retains its separate live authority. The
 * default JOURNAL_ONLY mode retains its old read-only path. Explicit
 * ORIGINAL_RPC uses the same real facilitator's original-only chain reader
 * and exact existing-record CAS; never settle/general maintenance/tombstones.
 * Neither mode manufactures chain authentication or service authority.
 */
export function createIssuedProviderNativeFundingRoles(options){
 if(arguments.length!==1)fail();const c=fields(options,['chain','requirement','serviceSelection','journal','maximumPendingReconciliations','pendingObservationMode','currentGuard']);brand(c.journal);
 if(!['JOURNAL_ONLY','ORIGINAL_RPC'].includes(c.pendingObservationMode)||typeof c.currentGuard!=='function'||types.isProxy(c.currentGuard)||!Object.isFrozen(c.currentGuard))fail();
 const serviceSelection=captureIssuedFundingPostServiceSelection(c.serviceSelection);
 const requirement=snapshotActiveUpfrontRequirement(c.requirement),selected=captureIssuedProviderChainSelection(c.chain,requirement);
 // Constructor is inert with respect to SDK/RPC/journal work. Only the real
 // bridge's explicit first verify/settle entry may acquire those capabilities.
 const facilitator=createIssuedProviderFacilitator({selected,serviceSelection,journal:c.journal});
 const chainObserver=c.pendingObservationMode==='ORIGINAL_RPC'?createZenonOriginalFundingChainObserver({facilitator,chainProfile:selected.chainProfile,
  expectedPayer:serviceSelection.holderId,maximumObservations:c.maximumPendingReconciliations,check:c.currentGuard}):null;
 const reader=F(original=>{brand(c.journal);if(c.currentGuard()!==undefined)fail();return chainObserver===null?A(READ,c.journal,[original.authorizationKey,original.transactionHash]):chainObserver.observe(original);});
 const observer=createIssuedProviderSelectedJournalObserver({requirement,readJournal:reader,maximumObservations:c.maximumPendingReconciliations});
 let stopped=false,stopHeld=false;
 const stop=F(function stop(){if(arguments.length!==0)fail();if(stopped)return;stopped=true;
  // Stop both state owners even if an entered callback is unknown. The same
  // provider close still has to be requested; no borrowed resource is closed.
  try{observer.close();}catch{stopHeld=true;}if(chainObserver!==null)try{chainObserver.close();}catch{stopHeld=true;}
 });
 const close=F(function close(){if(arguments.length!==0)fail();stop();if(stopHeld)fail();});
 const snapshot=F(function snapshot(){if(arguments.length!==0)fail();const v=observer.snapshot(),r=chainObserver?.snapshot()??null;
  return F({...v,closed:v.closed&&(r===null||r.closed),busy:v.busy||(r?.busy??false),held:v.held||stopHeld||(r?.held??false),scope:r===null?v.scope:r.scope,pendingObservationMode:c.pendingObservationMode,newChainObservation:r!==null,chainObservation:r,stopRequested:stopped});
 });
 const validateChallenge=F(function validateChallenge(challenge){if(arguments.length!==1)fail();validatePaymentRequired(challenge);
  if(challenge.accepts.length!==1||canonicalJson(snapshotActiveUpfrontRequirement(challenge.accepts[0]))!==canonicalJson(requirement))fail();});
 const localFacilitator=F({verify:F(async(...input)=>projectFacilitatorVerification(await facilitator.verify(...input))),
  settle:F(async(...input)=>projectFacilitatorSettlement(await facilitator.settle(...input)))});
 return F({official:F({localFacilitator,validateChallenge,reconcilePendingSettlement:observer.observe,maxPendingReconciliations:c.maximumPendingReconciliations}),
  stop,close,snapshot,chainProfile:selected.chainProfile,trustMode:selected.trustMode,remoteChainAuthenticated:false});
}
