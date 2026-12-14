import { matchesServiceCreditGrantDescription } from './service-credit-model.js';
import { types } from 'node:util';
import { createHash } from 'node:crypto';
import { decodeB64Json } from './x402-wire.js';
import { captureOriginalFundingSpendingPolicy } from './original-funding-spending-reservations.js';
import { captureApiCreditPurchaseExpectation } from './api-credit-purchase-expectation.js';
import { restoreOriginalPaymentCheckpoint } from './service-credit-pilot-original-payment-checkpoint.js';
import { captureApiCreditFundingGrantRecoveryReadyProfile, captureApiCreditFundingGrantRecoveryReadyRecord } from './api-credit-funding-grant-recovery-record.js';
import { captureApiCreditOriginalGrantQueryOutput } from './api-credit-original-grant-query-owner.js';
import { captureServiceCreditOriginalFundingGrantResult } from './service-credit-original-funding-grant.js';

const F=Object.freeze,D=Object.getOwnPropertyDescriptor,O=Object.hasOwn,SELECTIONS=new WeakMap();
function fail(){throw new TypeError('API_CREDIT_PURCHASED_GRANT_RECOVERY');}
function fields(v,names,frozen=false){
  if(v===null||typeof v!=='object'||types.isProxy(v)||Object.getPrototypeOf(v)!==Object.prototype
      ||Reflect.ownKeys(v).length!==names.length||frozen&&!Object.isFrozen(v))fail();
  const out={};for(const name of names){const d=D(v,name);if(!d?.enumerable||!O(d,'value'))fail();out[name]=d.value;}return F(out);
}
function state(selection){
  if(selection===null||typeof selection!=='object'||types.isProxy(selection))fail();
  const s=SELECTIONS.get(selection);if(!s)fail();return s;
}
/** Independent purchase and exact original DATA only. No row, current clock,
 * provider, key or grant supplies replacement terms or dispatch authority. */
export function captureApiCreditPurchasedGrantRecoverySelection(purchaseJson,originalPayment){
  if(arguments.length!==2||new.target!==undefined)fail();
  const c=fields(originalPayment,['resourceUrl','serializedCheckpoint','expectedPins'],true);
  const pins=fields(c.expectedPins,['binding','digests'],true);
  const binding=fields(pins.binding,['requestId','paymentHash','origin','contextId'],true);
  const digests=fields(pins.digests,['requestBody','paymentPayload','paymentRequirements','context'],true);
  const original=F({...c,expectedPins:F({binding,digests})});
  const checkpoint=restoreOriginalPaymentCheckpoint(original.serializedCheckpoint,original.expectedPins);
  const purchase=captureApiCreditPurchaseExpectation(purchaseJson,checkpoint.originalBytes.paymentRequirements,original.resourceUrl);
  // The purchase validator compared this exact header to the fixed offer.
  // Keep only its single funding requirement in the private selection.
  const {accepts}=decodeB64Json(checkpoint.originalBytes.paymentRequirements,{maxEncodedBytes:5464,maxDecodedBytes:4096});
  if(accepts.length!==1)fail();
  const {network,asset,payTo,amount}=accepts[0];
  const requirement=F({network,asset,payTo,amount});
  const selection=F({purchasedGrantRecoveryVersion:1,fundingResourceUrl:original.resourceUrl,
    paymentHash:checkpoint.binding.paymentHash,checkpointDigest:createHash('sha256').update(original.serializedCheckpoint).digest('hex'),
    holderId:purchase.holderId,authority:'NONE'});
  SELECTIONS.set(selection,{original,purchase,requirement,claimed:false,bound:false,observed:false,ready:null});return selection;
}
/** Check the declared policy only. This neither reads current spending nor
 * reserves funds. The policy validator bounds maxPayment by both totals. */
export function matchesApiCreditPurchasedGrantSpending(selection,policy){
  if(arguments.length!==2||new.target!==undefined)fail();
  const {purchase,requirement}=state(selection),p=captureOriginalFundingSpendingPolicy(policy);
  return p.accountId===purchase.holderId&&p.network===requirement.network&&p.asset===requirement.asset
    &&p.recipients.length===1&&p.recipients[0]===requirement.payTo&&BigInt(p.maxPayment)>=BigInt(requirement.amount);
}
/** Claim before any opener/guard callback. Reentry cannot borrow the same
 * selection twice. The separately pinned full ready-profile digest remains
 * mandatory at its existing owner and cannot be derived from the read row. */
export function claimApiCreditPurchasedGrantRecoverySelection(selection,expectedOriginal,accountId){
  if(arguments.length!==3||new.target!==undefined)fail();const s=state(selection);if(s.claimed)fail();s.claimed=true;
  const e=fields(expectedOriginal,['paymentId','originalDigest','fundingResourceUrl','paymentHash','requestId','checkpointDigest','queryDigest','profileDigest'],true);
  if(e.fundingResourceUrl!==selection.fundingResourceUrl||e.paymentHash!==selection.paymentHash
      ||e.checkpointDigest!==selection.checkpointDigest||accountId!==s.purchase.holderId)fail();
}
function claimBinding(selection){
  const s=state(selection);if(!s.claimed||s.bound)fail();s.bound=true;return s;
}
function bindReady(selection,s,{profile:ready,transactionHash}){
  const q=ready.query.originalFunding,p=s.purchase;
  if(q.offerId!==p.offerId||q.offerVersion!==p.offerVersion||q.holderId!==p.holderId
      ||q.capabilityCommitment!==p.capabilityCommitment||q.grantFundingCommitment!==p.fundingCommitment
      ||transactionHash!==selection.paymentHash||ready.checkpointDigest!==selection.checkpointDigest)fail();
  s.ready=ready;return ready;
}
/** Bind the purchase to a ready profile selected by the caller. */
export function bindApiCreditPurchasedGrantRecoveryProfile(selection,profileJson){
  if(arguments.length!==2||new.target!==undefined)fail();
  const s=claimBinding(selection);
  return bindReady(selection,s,captureApiCreditFundingGrantRecoveryReadyProfile(profileJson,s.original));
}
/** Apply the same purchase comparison to the independently pinned file row.
 * The file owner still has to confirm close before transport. */
export function bindApiCreditPurchasedGrantRecoveryRecord(selection,raw,expected){
  if(arguments.length!==3||new.target!==undefined)fail();
  const s=claimBinding(selection);
  return bindReady(selection,s,captureApiCreditFundingGrantRecoveryReadyRecord(raw,expected,s.original));
}
/** A closed historical query may report ACTIVE, EXPIRED, REVOKED or absence.
 * Recorded units/absolute expiry must remain the purchased terms. Expiry does
 * not erase history or liability, and none of these outcomes authorizes work,
 * activation, payment, compensation or release of the spending reservation. */
export function captureApiCreditPurchasedGrantRecoveryOutput(selection,output){
  if(arguments.length!==2||new.target!==undefined)fail();const s=state(selection);
  if(!s.claimed||!s.bound||s.ready===null||s.observed)fail();s.observed=true;
  const value=captureApiCreditOriginalGrantQueryOutput(output),ready=s.ready,p=s.purchase;
  if(value.fundingResourceUrl!==selection.fundingResourceUrl||value.paymentHash!==selection.paymentHash
      ||value.checkpointDigest!==selection.checkpointDigest||value.requestId!==ready.query.requestId||value.queryDigest!==ready.queryDigest)fail();
  const history=captureServiceCreditOriginalFundingGrantResult(value.history,ready.query.originalFunding),record=history.record;
  if(record!==null&&!matchesServiceCreditGrantDescription(record,p))fail();
  return value;
}
