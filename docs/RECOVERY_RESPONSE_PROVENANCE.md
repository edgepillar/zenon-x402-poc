# Exact local response binding during recovery

The normal product result and recorded-result recovery projection now share
the same pure original/dispatch-intent validation. Before returning local
response bytes, both validate the retained original, reconstruct the expected
intent from its funding revision, challenge/payment commitments and custody
policy, compare the serialized intent, and match the response original/intent
digests to those exact bytes.

First readback, exact replay and recorded-result inspection use the same
[response validator](../src/api-credit-recorded-service-result.js). It checks
the payment hash, network and funding URL against the funding record and
derives the result code from the bounded response body. It then checks the
complete V6 observation against its stored checksum under the
`zenon-x402:original-response-observation-v1` domain. Canonical encoding
allows the observation fields to be reordered. The response JSON string
itself must still match. This check establishes local consistency only.

The [payer transaction test](../test/payer-transaction-reads.test.mjs)
writes an observation, closes the writer and reads through a fresh read-only
owner over memory ports. The validator accepts reordered fields and rejects
a different payment or a changed body and code with the previous checksum.

A missing local response and an inconsistent one have different outcomes.
A missing response can yield a [cached result](API_CREDIT_RECORDED_SERVICE_RESULTS.md#reading-an-inspection-result)
that requires client reconciliation. An inconsistent response with a valid
backend success withholds the entire projection. The coordinator does not
query again or request another debit.

The controls compose the actual product, pure original/intent codecs, reference
ledger, recorded-result read owner and coordinator over declared memory SQL,
proof, file, epoch and channel ports. The full reference-grant control performs
100 declared calls and then reads its original response without another debit
or execution. It is not native 100-call acceptance or a capacity claim.

No installed SDK/core package, SQLite, socket, key/signature, nonce search,
actual PREPARE/payment, process reopening or native application is executed.
Physical release, native/Linux acceptance and G0-G5 remain OPEN. Earlier
observations retain their original source/runtime scope and failure status.
