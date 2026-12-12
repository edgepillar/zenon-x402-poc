# Recorded API results and exact replay

The fixed native API-credit product now returns the exact bounded response JSON
already observed and retained by its existing V6 service owner. Previously the
command exposed only a void callback-completion observation. Repeating an
original entered the no-resend owner and raised `RECOVERY_REQUIRED`, even when
that owner's validated response observation was present.

The product binding uses the same application's private V6 recovery-state reader.
The native budget-file owner is checked synchronously before and after that
read. The service reader requires the existing SERVICE phase, current funding
handoff, no close/active operation and an unheld budget-owner guard. Neither JSON
nor the command stream supplies a reader, module, factory or callback.

An explicit service command first passes the same existing canonical URL,
original-request and Authorization-metadata grammar used by the dispatcher.
The gate then reads the selected grant/request key. It compares the complete
original JSON, empty body and service URL, plus the funding identity/network,
revision, intent and declared response context. A different original is a
conflict, not a new attempt. Missing intent/response or uncertain custody,
submission, drain or funding history cannot authorize a resend.

For an exact recorded original, the response is returned without entering the
submission callback, creating a dispatcher, reserving units or executing again.
For a genuinely absent original, only the existing application submits once.
Its void callback must return successfully before a fresh current-state read can
return the stored response. A rejected/lost callback is never upgraded using a
later history read. The V3/V4/V5 owner's original no-resend/UNKNOWN policy is not
weakened. No second journal, grant, payment, signature or retry authority exists.

The API-credit command codec projects a closed versioned result with grant and
request IDs, exact response JSON/result code, replay status and local-observation
labels. Result grant/request IDs must match the explicit command. Ordinary
funding/recovery codecs remain void-only for service calls.
The original Authorization string is not returned or stored by the result gate;
secure erasure of strings or caller/native copies is not promised. Request/auth
metadata parsing is not cryptographic proof verification. The command transport
remains the existing private owned FIFO boundary.

The gate rejects concurrent/reentrant work and revokes result publication on
close. It invokes the original close once, joins its own pending result work,
and keeps uncertain outcomes HELD. A late callback cannot change a refused
result or admit another attempt. Reading historical success supplies no future
dispatch, economic, cleanup or ownership-transfer authority.

Qualification uses the actual product gate, application, command/channel codecs
and in-memory service-credit reference model. The funding/grant activation,
native children, file owner and V6 history are declared memory ports; the model
activation is the existing trusted MOCK reference record. Two deterministic
100-request scenarios verify 100 unit consumptions, one declared funding/grant,
and an exact replay with no second submission/reservation/execution. Model
serialization/reconstruction is same-process DATA, not SQLite reopen or restart.
Changed native wiring receives parser checks only. No SDK/core package, SQLite,
socket/TLS, key/signature, nonce search, native child, real PREPARE or payment is
executed. G1 native 100-call acceptance, authenticated funding/grant, fresh-process
recovery, Linux and G2 remain open.

## Exact 100-request budget

The selected product admits 100 service custody records and 100 service wire
starts. The funding POST has a separate one-start transport; restoring the
original during handoff does not send another funding POST. Exact recorded
service replay uses the same current V6 history reader and consumes no new
service wire start, reservation or execution. A new request after grant
exhaustion remains a refusal; uncertain work never refunds or renews a budget.

All existing service upper bounds, one-concurrent-request policy, byte/time
limits, ownership checks and original-only behavior remain unchanged. DATA
controls use declared memory history/native children and a reference grant;
they do not establish native transport counts, SQLite durability or G1/Linux
acceptance.

## Original-only recorded-result query candidate

The explicit `--recorded-result-fd` operator mode connects an existing V6
no-dispatch query to a separate bounded product output. It preserves the
original checkpoint/proof, same-connection before/after checks and ordered
payer/backend close. The legacy inspection grammar still rejects payloads.

`cachedResult` is a powerless backend assertion for the exact original.
`responseJson` is present only for the exact local observed response matching
that cache and funding context; backend-only success leaves it null. Neither
form changes local uncertainty, grant counters or future authority. A cached
backend success alongside `CLIENT_RECONCILIATION_REQUIRED` remains that state.
No key, signing, funding, pricing, reservation, execution or resend is entered
by this query. See [the operator contract](API_CREDIT_OPERATOR_CLI.md) for input,
close and output bounds. Reconstructed reference DATA is not native restart or
proof-verification evidence; those G1/G2 gates remain OPEN.

## Binding a recorded receipt to its execution

For `execution-receipt-unit-v1`, a matching cached response and stored
commitment alone cannot identify the correct receipt. On successful durable
completion, original-request lookup and replay preparation, the store looks
up the request's offer and version in the same transaction. It checks the
one-unit request and derives the expected success commitment from the
execution ID using the provider's receipt rule. Other cost policies retain
their existing result rules.

A mismatched completion rolls back, preserving the existing fence and held
unit. A mismatched lookup or replay returns no result. The raw ledger snapshot
remains available for provider admission and diagnosis. The 100-request DATA
control uses a memory database port and exercises both a misplaced receipt
and a matching pair of misplaced response and commitment. It does not exercise
native SQLite, process restart or authenticated delivery.
