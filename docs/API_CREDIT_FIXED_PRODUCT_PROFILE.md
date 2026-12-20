# Fixed API-credit product entry

The named `runBuyerApiCreditProductCommands` entry in `src/buyer-cli.js` selects
one operator-supplied funding challenge, one provider origin, network, asset and
recipient. It uses the actual existing native API-credit command/application
owners. The generic API-credit component and legacy argv behavior remain
separate. This is an implemented source entry, not an accepted native launch.

The product selection requires exactly `productProfileVersion: 2`, the external
original `paymentRequiredHeader`, canonical `purchaseExpectationJson`,
`configuration`, `spendingFile` and `spending`.
The command entry additionally requires the existing `input`, `output` and
`limits` ports. The service configuration supplies only `assetInfo`,
`contextLimit`, `transportOptions` and `deadlineMs`; its challenge validator is
fixed by this binding, never supplied by the profile or command stream.

The original header must pass the existing bounded wire codec, contain one
active upfront offer and match the fixed funding resource. Its network, asset,
single recipient and amount must fit the existing persistent spending policy.
The local custody/start limits must accommodate 100 distinct service requests
and one exact replay. This is a correctness scenario, not a capacity guarantee.
The fixed operator bootstrap also rejects command/line/input/output budgets
provably too small for the 106-command scenario before credential acquisition.
These codec-derived byte floors are necessary bounds and do not guarantee that
larger real packets fit. Configured limits and ordinary runtime refusals remain.
The selected challenge is detached. Its semantic fields are rechecked by the
fixed official-client callback, and preparation must retain the exact original
header bytes. A coherent different offer is rejected before the application
enters its spending reservation, read/material work or signer. Handoff also
requires the same header; actual original/pin/grant checks remain with the
existing lifecycle and V6 owners.

The caller supplies an exclusive already-existing SDK key handle and frozen
day reader through the existing configuration protocol. This source adds no
secret loading, key construction, environment defaults, caller-selected module,
client/store factory or automatic pin adoption. The [operator CLI source candidate](API_CREDIT_OPERATOR_CLI.md) supplies the
keyless bootstrap and separate existing-key credential channel. Accepted native
startup, Linux execution and physical key/resource release remain open.

One-use product capture feeds the existing one-use native selection. That
selection still rechecks key method shape and the original CA digests before
budget-file/wallet acquisition. The product gate does not create another
signer, reservation journal, funding attempt or retry state. Every result,
UNKNOWN/HELD outcome and close promise remains owned by the original
application. Physical file release follows its existing close chain.

These are declared local offer/trust inputs. Equality and schema checks do not
authenticate a provider, running chain, genesis, finality, grant or delivery.
G3 trust acceptance is required before any actual network run. The complete
SDK/core/SQLite/HTTPS application, Linux, fresh-process reopen, signer loss,
atomic cross-process owner fencing and physical release remain unqualified.
Current user instructions disable native execution. DATA application ports are
declared in memory; native source receives parser checks only. The separate
required 108-control CI workflow is unchanged.

## Explicit purchase expectation

Before credentials or funding, the fixed buyer compares independently operator-selected public terms with the existing provider funding commitment. `purchaseExpectationJson` is at most 16384 UTF-8 bytes of canonical JSON, with exactly `purchaseExpectationVersion: 1`, `offer`, `selection`, `terms` and `authorityProfile`. The existing closed fixed-funding and provider-authority metadata contracts define all nested fields. Copying an untrusted challenge into the expectation and accepting it automatically does not establish approved terms.

`offer` requires the model/provider/service/resource identities, resource binding, offer identity/version, cost-policy identity and funding-policy identity/version. `selection` requires the same offer identity/version, holder and capability commitment. `terms` requires the funding-policy identity/version, total units, absolute expiry and complete active upfront requirement: exact amount, asset, payee, network, timeout, chain identifier/genesis and minimum confirmations. `authorityProfile` requires profile identity/version, verifier version, authority-record digest, matching network/chain and explicit confirmation policy. The [synthetic fixture and independent hash vector](../qualification/api-credit-purchase-expectation.fixture.mjs) show the exact shape without authentic provider, credential or payment data.

The buyer uses the existing fixed-term validator and provider commitment calculation for public metadata only. Its temporary policy callback is not returned, retained, supplied to an owner/store or used for activation. The complete declared requirement and issued resource tags must match the original header. Missing/changed economics, generic untagged headers, duplicate/noncanonical JSON, inconsistent fields and old versions refuse. The header is never rewritten. At least 100 declared units are necessary for the fixed correctness scenario; this does not authenticate the cost policy or promise 100 delivered calls.

Metadata comparison is clock-free. It accepts equal historical terms without
refreshing the expiry, supplying defaults or authenticating a provider. Both
version 2 entries require the same immutable expectation. Version 1 still
refuses without migration. The fixed native command binding forwards the
expectation unchanged. Choosing new terms never authorizes replacement of a
retained payment. Generic entries retain their own contracts.

### Buyer funding deadline

The fixed RUN coordinator checks the captured absolute expiry before reading
the credential, acquiring the key and opening the session. An otherwise valid
offer with too little time left retains `publicProfileAdmission: ACCEPTED`. Its refusal cannot stand in
for the changed-offer check. DP and non-DP products check again on entry to
preparation and submission, including after the recovery owner reads custody.
These checks use local UTC epoch milliseconds. A reading at or after
`expiresAt`, an invalid clock reading or a backward step retires that profile
for fresh funding and new service dispatches. The inner and outer
application bindings share this state.

For new funding the buyer also requires more than 1,000 ms remaining.
The [session](../src/buyer-original-funding-command-session.js) allows 64
starts per 1,000 ms. Request 65 of 100 must wait until at least one full
window after the first completion. Exactly 1,000 ms would put that start
at or beyond the exclusive deadline, even with instant funding and replies.
The buyer derives this minimum from the fixed request count and the
[service limits](../src/service-credit-http.js). It compares remaining
wall time without changing the session's monotonic pacing clock.

After funding, new service calls need only pass the existing expiry check
and service rules. They do not each require another full window.

Expiry does not discard an already prepared checkpoint. Commit with the
independent pins, inspection, recorded replay and close keep their existing
rules. A failed inner check after the submission claim leaves recovery HELD.
There is no new attempt, release of the reservation or replacement payment.

The clock check covers admission only. It cannot establish clock agreement
with the provider, cancel an operation already in progress or guarantee that
issuance or any of the 100 calls will finish in time. The provider still
decides eligibility. Native and restart acceptance remain open.

### Service request starts and recorded results

The fixed buyer checks the current service transport's lifetime
`requestStarts` count against the selected `maxRequestStarts`. Funding and
the grant query use separate transports. A new result reader on the same
client sees the same remaining budget.

For example, a purchase of 101 units can have 128 custody slots and only
100 service starts. After 100 successful calls the buyer can still read
the first response. A new ID first gets a history lookup. On a miss, the
buyer refuses the call before submitting a new original to V6, so that
call cannot leave a dispatch intent. The remaining unit stays on the grant.

The service client handles one request at a time. The first observation
can include earlier transport starts. Every reader on this application
shares that baseline. Each fresh response requires one additional start
and the count must stay unchanged through readback. History reads and
the intervals between calls must also leave it unchanged.

For example, if the count rises from 99 to 100 between calls, the buyer
holds all readers before another history lookup or submission. Even at
the configured limit this gap cannot establish which request started.
The operator retains the previous reply and cannot certify a refusal
before dispatch. A missing or decreasing count also holds the owner.
The provider ledger separately establishes debit and execution counts.

### Service deadline and recorded results

For a fixed purchase the buyer first checks the existing service record.
A valid match returns the same response without another debit. On a miss,
the buyer checks the same absolute deadline immediately before entering
the submission callback. Time spent [waiting for the service window](API_CREDIT_OPERATOR_CLI.md#sending-100-requests-in-one-operator-session)
and reading history counts against the purchase lifetime.

If the deadline has passed, the command session stops with its previous
reply intact. It issues no new receipt and skips later queued commands.
An open application can still read earlier records. A clock rollback cannot
renew the purchase through a second binding of the same profile.

Only a refusal tied to the same input and returned promise establishes
that dispatch never started. Once the callback starts, expiry cannot
discard a completed response or clear an uncertain submission. The
provider independently enforces grant validity.

## Purchased grant handoff

The fixed source product additionally requires the purchase holder to equal the selected existing payer identity before credentials. Its service CA must fit the existing ready-query limit of 8192 base64 characters. The native product captures that same CA and the existing service deadline as immutable lookup policy; it supplies no caller-selected query module, store opener, key or transport factory.

At commit, the already-created ready version-one grant-query profile must match the captured purchase offer/version, holder, capability and funding commitment, the same independently pinned original checkpoint, the selected CA and the existing service deadline for request plus close. Refusal occurs before retaining the query, committing the checkpoint or sending funding. No grant ID is guessed at that stage. Proof bytes remain externally supplied DATA; the product creates no proof or signature.

A BOUND funding receipt must carry the transaction hash retained at commit.
Explicit handoff checks the original bytes, pins, header and selected grant
before claiming one lookup. The fixed binding uses the ready profile and the
same spending-file guard. The lookup is one internal GET outside custody
transactions and opens no second payer or spending store. After observing
query close, the wrapper rereads the same custody record and delegates to
the child. Only a successful handoff returning the selected grant lets the
wrapper accept service requests for that grant.

An early service call or a different grant ID is refused before the child
reads request history. This local refusal leaves the direct application
usable. The CLI still stops on a failed service command. Once the child has
entered, the returned recorded result must match the grant and the request
ID captured at entry, including on replay. A missing or inconsistent result
leaves the owner HELD because the service may already have consumed units.
This check never issues a replacement request or modifies a debit.

Before accepting even the first result, the fixed buyer compares the
challenge digest with the digest of the encoded payment requirement it
selected at startup. It checks the custody limit against the selected
store policy. Both checks apply on fresh readback and on first replay
under a new owner. The signed transaction hash is checked separately.

The single-original lifecycle uses the checkpoint it already restored
against the independent pins. The pins cover decoded bytes. To match V6
it computes separate digests over the encoded payment and challenge
headers. It also binds the transaction hash and selected grant. This
frozen comparison record becomes available only after wallet close and
successful service restoration. The recorded buyer omits it from its
inspection output and result.

A foreign grant cannot enter the history reader. The caller can still
use the selected grant. Both sides of each lookup must see the same
handoff record, including a miss that might otherwise permit dispatch.
The first response must match the payment header from that handoff.
Only the BOUND revision comes from the first validated V6 record and
must remain the same across request IDs. A mismatch withholds the
result and leaves the owner HELD. The buyer cannot infer whether the
service already ran and does not retry.

The recorded-result owner remembers the validated observation checksum for
each grant and request pair it has seen, including results first seen on
replay. Each replay still reads the current record. A missing row or changed
commitment puts this owner in HELD before another submission can start.
If the first lookup finds the requested pair with a different cost
ceiling, the buyer validates the retained row and checks the handoff
again before returning `ORIGINAL_CONFLICT`. This returns no result. The
unchanged original remains available for exact replay. Its checksum
still counts toward the custody limit. A subsequent gap cannot make the
key eligible for submission. New pairs cannot evict earlier ones.

A foreign row, missing response or changed handoff puts the owner in
HELD, even when the caller's request also differs. Once submission has
started, any original mismatch on readback is UNKNOWN. The comparison
keeps no response bodies or proof headers.

For an `execution-receipt-unit-v1` purchase, the buyer also requires each
new grant and request pair to have a distinct receipt code in the form
`sha256:` followed by 64 lowercase hexadecimal characters. The first
observation can be a readback, a local replay or a validated row found
during a conflicting lookup. The owner retains one
fingerprint per observed pair within the same custody limit. A repeat of
the same pair must still match its recorded checksum. Other cost policies
may return the same result code for different requests.

For this one-unit policy, the number of distinct validated pairs also
has a purchase limit. A purchase of 100 units with 128 custody slots
cannot support a 101st distinct success. Once this owner has seen all
100, it refuses an unseen ID before reading or submitting it. An exact
repeat still requires a fresh read. Neither a repeat nor a higher
`maxCostUnits` consumes another slot. A larger purchase cannot increase
the selected custody limit.

The command session stops at either limit and retains the preceding
reply. For example, a buyer with 101 units and 100 custody slots stops
after 100 distinct receipts. The unused unit stays on the grant. The
session does not report an uncertain dispatch for the refused call.
An embedded buyer can [select the completed requests](API_CREDIT_RECORDED_SERVICE_RESULTS.md#recover-the-completed-requests-after-a-refusal)
using the original session and transcript, even at the custody limit.

### Available units at handoff

For the one-unit receipt policy, the buyer also limits new submissions
to the available units reported by the matched original grant query.
The two limits count different things. The purchase total limits distinct
receipts, including historical results. The available balance limits only
new dispatches after handoff. Every reader on this application shares it.

For example, if 99 of 100 units were already spent, reading a prior result
leaves one new submission. If the remaining unit was held, the reader can
still return an exact local match. A miss stops before the submission callback
and leaves earlier results readable. If the buyer cannot apply a partial
balance to the selected reader, it holds the application before handoff.

This limit cannot increase during the session. A later release of held units
does not replenish it. The observation can be stale and another client may
spend credit after the query. The provider checks each request independently.

A malformed or reused receipt withholds the result and puts the owner in
HELD. The service may already have run. This check cannot undo a debit,
authenticate a provider or prove delivery. The stopped ledger must still
link the receipt to the execution of that original.

### Multiple readers of a live purchase

Binding the same live application again requires the original profile
object and the same V6 read function. Each reader counts its own calls
and results. All readers share the purchase limits, observed checksums,
[service input digests](API_CREDIT_RECORDED_SERVICE_RESULTS.md#repeating-a-call-through-a-live-reader),
receipt fingerprints, funding revision, pending operation and close.
An uncertain outcome holds every reader, including later bindings.

For example, two readers can each return 50 distinct receipts against
one 100-unit purchase. Even with room for 128 requests and 128 transport
starts, a third reader cannot submit a new ID. Any of the three can read
the first response while the owner is open. Every repeat checks the
current V6 record. Losing a previously observed row stops the application.

Direct submissions through these readers share the provider's pacing
limit of 64 starts per 1,000 ms. After 32 new calls on each of two
readers, a third reader waits until one second has passed since the
first completion. Time already spent waiting in the command session
counts. Known repeats and explicit history reads skip this wait.

While waiting, the reader keeps the operation slot and the captured
input. It has no borrowed store record or reserved dispatch. After
waking it checks the same live transport and reads history before
considering new work. A record that appeared meanwhile can satisfy the
request. If the monotonic clock advanced but the first alarm woke up to
5 ms early, the reader waits once for the remaining interval rounded up
to a whole millisecond. A second early wake, a larger shortfall or an
expired purchase blocks a fresh dispatch. Closing any reader cancels
either wait for all of them.

This state belongs to one application object in one process. Independent
applications do not share it, even with identical purchase data. Reopening
after restart still requires verification against durable records.

The [memory controls](../qualification/recorded-response-provenance.behavior.mjs)
exercise missing and changed records at the application boundary. They do
not establish physical persistence or restart behavior.

The [handoff controls](../qualification/purchased-grant-handoff.behavior.mjs)
run the 106-command sequence through both the existing DP selection and
the non-DP V3 selection with declared in-memory dependencies. Each expects
105 replies, 100 distinct executions and the first result on exact replay.
The overlap case exercises two calls on one application. It does not
establish concurrent worker behavior, native transport or durable restart.

The buyer reconstructs the [grant description](../src/service-credit-model.js)
from the reported activation ID and the purchase. The resulting grant ID
must match both the closed lookup and the caller's selection. A conflict
keeps the buyer held before service handoff, even if the two supplied
grant IDs agree. The lookup omits the full activation evidence, so the
buyer cannot independently recompute the activation ID from this record.

The historical result must identify the exact retained original/query and the explicit grant, offer, holder, capability, purchased total units and absolute expiry. NOT_RECORDED, EXPIRED, REVOKED, conflicts or UNKNOWN withhold handoff. ACTIVE is only a historical necessary condition: current service grant/capability/expiry/budget checks remain required. Equality or funding ACK supplies no new grant, payment, signing, dispatch or delivery authority. Late verified funding retains its original obligation even when service handoff cannot proceed; no compensation, refund or second payout is inferred.

Pending/opaque/unknown query ownership keeps the application HELD and blocks a competing child/file close. A returned invalid text receipt is a known synchronous return; after known query closure the existing child may be stopped once, while the semantic conflict and final verdict remain HELD. A throwing/unreturned custody receipt remains unknown and blocks that stop. Reentry and late results cannot repair HELD, restart lookup, resend funding or renew economics. These are cooperative source observations, not atomic process fencing, an OS deadline or physical-release proof. Native/Linux/100-call/reopen acceptance remains OPEN.
