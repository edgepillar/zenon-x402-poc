# RPC responses and observer inputs

[Linux acceptance guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [Current status](../../STATUS.md)

Use the [buyer transcript](requests.md#prepare-the-buyer-transcript) and the original synthetic transaction for the selected routes. Preserve the order of the provider observations.

Run examples from the repository root. Native G1 acceptance remains open.

- [Prepare the clean RPC fixture](#prepare-the-clean-rpc-fixture)
  - [Prepare a stable RPC cycle from observations](#prepare-a-stable-rpc-cycle-from-observations)
  - [Generate provider lookups from the retained transaction](#generate-provider-lookups-from-the-retained-transaction)
- [Prepare buyer and RPC files together](#prepare-buyer-and-rpc-files-together)
  - [Build the clean files from two base profiles](#build-the-clean-files-from-two-base-profiles)
  - [Try the clean preparation example offline](#try-the-clean-preparation-example-offline)
- [Plan the unsigned observer request](#plan-the-unsigned-observer-request)
- [Prepare the observer from retained replies](#prepare-the-observer-from-retained-replies)
- [Prepare Linux host values before building the profiles](#prepare-linux-host-values-before-building-the-profiles)

## Prepare the clean RPC fixture

For a stable synthetic read cycle, prepare the four routes from one
reviewed cycle per buyer route and the full provider sequence. This
optional DATA command needs no listener, SDK, signing key or database.
Keep its input and output private. The provider transcript includes the
previously selected transaction.

```sh
node --no-addons --no-experimental-sqlite --permission \
  --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-rpc-fixture \
  < "$SPV_TASK_SCRATCH/rpc-selection.private.json"
```

Supply a canonical JSON object with exactly five string fields.

| Field | Reviewed input |
| --- | --- |
| `runProfile` | The buyer bootstrap from transcript preparation |
| `providerProfile` | The V3 FRESH provider bootstrap with JOURNAL_ONLY for the same run |
| `fundingCommands` | The same four LF-terminated funding frames, in order |
| `inclusion` | Canonical JSON containing only `transactionHash`, `momentumHeight` and `momentumHash` from the independent observer selection |
| `rpcCycle` | Canonical version 1 RPC fixture text with one cycle each on `/rpc/first`, `/rpc/second` and `/rpc/account`, plus every provider row on `/`, [version 2 observations](#prepare-a-stable-rpc-cycle-from-observations) or [version 3 planned lookups](#generate-provider-lookups-from-the-retained-transaction) |

The buyer and RPC preparations check the same original request, context,
funding URL, checkpoint and grant query. The query deadline includes
close grace. The buyer checks the transaction hash in its reviewed reply.
RPC preparation checks the hash in the independent inclusion selection.
Neither command derives these expectations from a running application.

Before expanding the cycle, RPC preparation also matches the provider's
offer, selection, terms and funding URL to the buyer. It checks the
provider's header limits for funding and grant lookup. The full preflight
still checks service headers and the actual provider control frames.

The command repeats each buyer route five times for quote, assembly,
validation, post-sign observation and the final read before custody. It
preserves the entire provider route once, including any declared polls.
The expanded transcript must fit 4 MiB and match the same offline read
codecs, checkpoint, ports and inclusion as the full preflight. For cycles
with different replies, continue to supply a full reviewed transcript.

Use the exact `rpcFixture` string without a trailing LF in
`rpc-fixture.json`. Compare `fixturePins.rpcFixture` and `expectedRpcCalls`
with the independent review. Check `minimumProviderJournalBytes` against
the selected journal limit. The outer result is a preparation receipt.
Full preflight must still check the profiles, proofs and observer together.
The preparation command never starts the buyer, provider or RPC server.

### Prepare a stable RPC cycle from observations

When both buyer reads agree and the frontiers stay fixed, supply
`rpcCycle` as a canonical JSON string of at most 1 MiB with the following
fields. The same input works with `--prepare-rpc-fixture`,
`--prepare-clean-fixtures` and `--prepare-clean-bundle`. Use the reviewed
result values directly, without JSON-RPC envelopes or method arguments.

| Field | Value |
| --- | --- |
| `version` | Integer `2` |
| `originalTransactionHash` | The hash shared by the retained transaction and independent inclusion |
| `frontierMomentum`, `frontierAccountBlock` | Shared results of `getFrontierMomentum` and `getFrontierAccountBlock` |
| `buyer.heightTwo`, `provider.heightTwo` | Separately selected `getMomentumsByHeight(2, 1)` replies |
| `buyer.accountInfo`, `provider.accountInfo` | Separately selected payer account replies |
| `buyer.sporks`, `buyer.plasma` | One spork page at offset 0 with limit 128 and the matching required-work quote |
| `provider.networkInfo`, `provider.syncInfo` | The two node readiness replies |
| `provider.token` | Required only for assets other than ZNN and QSR. Omit for either native asset. |
| `provider.unconfirmed` | One complete empty page with `count` 0, `list` empty and `more` false |
| `provider.polls` | Ordered post-publication lookup results. End with the original block and its matching confirmation. Earlier results may be `null` or the same block awaiting confirmation. |

Preparation takes the ports from the profiles, derives the quote parameters
from the funding intent and copies the original block from its checkpoint.
The synthetic provider sequence includes two lookup misses, one unavailable
subscription and one expected publication. No request is sent. The provider
route allows at most 128 rows including the polls. The server still requires
the expanded version 1 fixture. Its 4 MiB limit and independent checks apply
to all three input formats.

For a worked DATA example, see `rpcObservationsExample` in the
[fixture preparation tests](../../qualification/api-credit-linux-offer-refusal.behavior.mjs).
The [clean preparation test](../../qualification/api-credit-linux-clean-preparation.behavior.py)
compares the resulting manifest and staging inputs with the full example.

### Generate provider lookups from the retained transaction

For synthetic polls that use the same original block, set the cycle
version to 3. Keep the version 2 observations except for `provider.polls`.
In its place supply exactly one `provider.pollPlan` object. For example,
the following selection models a missing lookup, a pending lookup and
one final confirmation.

```python
provider["pollPlan"] = dict(
    beforeConfirmation=["MISSING", "PENDING"],
    basePlasma=selected_base_plasma,
    confirmationDetail=dict(
        momentumHeight=selected_height, momentumHash=selected_hash,
        momentumTimestamp=selected_timestamp, numConfirmations=selected_depth,
    ),
)
```

Use a nonnegative safe integer for `basePlasma`. Select the four
confirmation fields independently. Keep the transaction hash in the cycle
and the inclusion position in the funding selection. Supplying both
`polls` and `pollPlan` fails. For other lookup result shapes use version 2.

The producer restores the original transaction from the retained checkpoint
and checks its hash against both selections. Each `MISSING` yields null.
Each `PENDING` yields that transaction with the selected base plasma, an
empty descendant list and a null confirmation. The producer appends exactly
one confirmed result, including when `beforeConfirmation` is empty. The
128-row provider limit includes readiness, publication and the final lookup.
The compact input is limited to 1 MiB and the expanded transcript to 4 MiB.
Only the expanded version 1 transcript reaches the fixture reader.

**Budget for each wait before choosing a delayed confirmation.** The
fixture declines the subscription, so the
[inclusion loop](../../src/zenon-payment.js) has no notification to wake it.
Each missing or pending lookup after publication needs a nominal 1,000 ms
before the next lookup. The two misses before publication and the final
confirmation add no waits. The example above reserves 2,000 ms.

The selected requirement's `maxTimeoutSeconds` must exceed the number
of waits. Each of the following limits must exceed the total wait in
milliseconds. Equality leaves no room for the final lookup and reply.

- Buyer `fundingDeadlineMs` and `client.requestDeadlineMs`
- Provider `ingress.requestResponseDeadlineMs` and `ingress.idleSocketDeadlineMs`

The default example expects immediate confirmation. To prepare two
waits in one pass, use the [version 4 inputs](fresh.md#choose-disk-limits-and-confirmation-timing-in-version-4).
For the editable route, feed the [public version 3 example](fresh.md#try-the-version-3-rehearsal-in-memory)
to `--public-template-sha256`. Apply these changes only to that example's
editable `options` and `selection` objects.

```python
options["observations"]["provider"]["pollPlan"]["beforeConfirmation"] = ["MISSING", "PENDING"]
options["lastStartMs"] = options["firstStartMs"] + 60000
del options["issuedAt"]
timing = selection["scenario"]["timing"]
timing.update(fundingDeadlineMs=3000, serviceDeadlineMs=3000)
timing["client"]["requestDeadlineMs"] = 2500
timing["ingress"].update(requestResponseDeadlineMs=2300, idleSocketDeadlineMs=2400, closeGraceMs=3000)
```

The client shares its request deadline with service calls. The provider
close grace must cover its response deadline. Pin the edited document,
[recalculate the funding window](fresh.md#convert-a-reviewed-template-to-the-private-input-pair)
with `--schedule-sha256` and [rehearse the pair](fresh.md#rehearse-all-17-inputs-from-a-fresh-purchase)
with the example's public capability bytes.
These checks reserve the requested delays only. They cannot predict
transport, storage or processing time.

## Prepare buyer and RPC files together

Use this option for a stable read cycle when all public selections are
available. It builds both transcripts from the same four funding frames
and buyer profile. It checks the ledger, spending, signer, provider,
activation and refusal selections against the resulting buyer transcript
before returning any output. It independently recalculates the selected
grant ID and checks whether the provider can hold the projected state for
all 100 requests. This checks the serialized model against the configured
state limit. Physical disk use and SQLite behavior require a separate run.
A mismatch or insufficient capacity stops preparation without rewriting
any input. Keep the input and output private.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-clean-fixtures \
  < "$SPV_TASK_SCRATCH/clean-selection.private.json"
```

Supply one canonical JSON object with fifteen string fields.

- Include all six [buyer transcript fields](requests.md#prepare-the-buyer-transcript).
- Add `providerProfile`, `inclusion` and `rpcCycle` from the RPC selection.
  Supply the shared `runProfile` and `fundingCommands` only once.
- Add the exact `ledgerProfile`, `signerProfile`, `providerJournalProfile`,
  `providerActivation`, `negativeProfile` and `offerRefusalProfile` strings.

A version-2 `CLEAN_FIXTURES_PREPARED` result contains the three generated
strings `commands`, `runReplies` and `rpcFixture`, the expected RPC counts,
`minimumProviderJournalBytes` and `recordedHistoryInputPin`. The last field
covers the byte length and SHA-256 of the recovery line, including its LF.
It adds no file to the manifest. Preserve older receipts with their original
revision. Version 1 lacks this field.

Preparation uses the recorded history decoder to check all 100 original
requests in order. It excludes the replay. Compare this pin with the one
derived independently by the Python candidate check. For clean and retained
funding runs the harness also requires the Node preflight to match before
starting the provider or the buyer. The refusal mode has no history read.
Preserve the exact strings, including the LF endings of both buyer files.
Compare all thirteen `fixturePins` with the selected inputs and generated
files. The ordinary manifest also needs independent pins for
`observerPreparation`, `credential`, `providerTls` and `rpcTls`.
Keep those four files outside this command. Proof verification and
observer matching remain separate preflight steps.

### Build the clean files from two base profiles

Use `--prepare-clean-bundle` to generate eight derived profile texts
without copying the commands, replies or original requests. Keep the
same seven or eight input strings used for [funding frame preparation](requests.md#generate-the-four-funding-exchanges-from-the-request-plan).
Add exactly three strings to that original object.

- `rpcCycle` supplies the reviewed single cycle described above.
- `serviceAuthorizations` encodes a canonical array of exactly 100 existing
  header strings in request plan order. Each header has a 1,024-byte limit.
- `profilePlan` encodes a canonical object with the ten fields below.

| Fields | Selection |
| --- | --- |
| `version`, `expectedCostUnits` | Both must be the number 1 |
| `recoveryDeadlineMs`, `journalOperationBudgetMs`, `maximumUnresolvedAgeDays` | Recovery, journal and unresolved-history limits |
| `observerRecordKey` | Independent observer record key, checked again against the separate observer during manifest assembly |
| `foreignGrantId`, `changedRequestId`, `changedMaxCostUnits`, `refusedOfferVersion` | Explicit alternative values for the refusal checks |

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-clean-bundle \
  < "$REVIEWED_BUNDLE_INPUT"
```

Review the complete `CLEAN_BUNDLE_PREPARED` line including LF. Its
`profiles` object contains the two base texts plus the recovery profile and
reply template, ledger, signer inspection, journal setup, activation,
negative and offer refusal selections. Its `prepared` string is the same
version-2 receipt produced by the fifteen-field method. The generator
uses the original spending codec and the first request for recovery.
It preserves each original header in place. No proof is created or
verified in this step. Keep the 16 MiB input and output limits separate.

### Try the clean preparation example offline

```sh
python3 -I -S -B qualification/check-clean-preparation.py
```

The [example](../../qualification/check-clean-preparation.py) uses two local
Node processes. The first builds a synthetic fifteen-field selection in
memory. The second runs the same `--prepare-clean-fixtures` command shown
above. Python recomputes all thirteen file pins and the ordered history
input from the 106 commands and 105 reply templates. A successful run
prints `CLEAN_PREPARATION_DATA_MATCHED` with counts only.

The synthetic proofs are invalid by design. The example opens no database
or listener and supplies no observer, credential or TLS files. Keep it
separate from the private inputs for a real acceptance run.

## Plan the unsigned observer request

The [task channel](channel.md#plan-the-task-channel-before-collecting-headers) can
project the provider's first observer request before an attestation
envelope or service headers exist. Use this standalone form when both
version-3 profiles already include the task paths and spending policy.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --plan-observer-request \
  < "$SPV_TASK_SCRATCH/observer-plan.private.json"
```

Supply the four canonical strings from [grant planning](requests.md#plan-the-clean-grant-before-preparing-service-requests)
and one more string, `replies`. Encode one to four original reply strings
as a canonical JSON array within 262,144 UTF-8 bytes. Preserve the page
boundaries, order and exact text of each reply. Leave out the request,
envelope and all private key material.

Require exit zero and one `OBSERVER_REQUEST_PLANNED` line. Compare
`predictedGrantId` with the grant plan. Review the canonical
`observerRequest` string and the final `observerRevision` against the
independent purchase, authority and transaction position. In the
worked example, one page reaches revision 3 and two pages reach revision
5. Both lead to the same grant but different request bytes. An incomplete
observation or conflicting position produces no request.

For a reviewed task channel, [prepare the observer message](channel.md#prepare-the-observer-message)
to bind the exact request to its validity interval before returning an envelope.

Keep the entire result private. It has no signature and grants no
authority. The later fixture still requires the independently retained
request and envelope. Application acceptance must compare the actual
provider outbox with the retained request and verify the attestation.

## Prepare the observer from retained replies

Use this DATA command when the original synthetic observation replies,
provider request and corresponding envelope are available. Keep the
input and output private. The result includes the retained replies.

```sh
node --no-addons --no-experimental-sqlite --permission --allow-fs-read=src --allow-fs-read=qualification \
  qualification/api-credit-linux-acceptance-preflight.mjs --prepare-observer-fixture \
  < "$SPV_TASK_SCRATCH/observer-selection.private.json"
```

Supply a canonical JSON object with exactly four string fields. Each
string contains canonical JSON without a final newline, up to 262,144
UTF-8 bytes.

| Field | Reviewed input |
| --- | --- |
| `providerProfile` | Same version-3 `FRESH` profile in `JOURNAL_ONLY` mode used for the bundle |
| `replies` | Array of one to four raw reply strings in observation order. Preserve their exact text, including field order |
| `request` | Independently retained provider attestation request for this original |
| `envelope` | Corresponding public attestation envelope |

The producer replays the replies in memory and uses the revision before
each applied reply. A single reply can advance the lineage, page and
inclusion state. Do not count replies to calculate revisions. Changing
the page boundaries can change the first confirmation receipt even when
the transaction and final Momentum are unchanged.

On `OBSERVER_FIXTURE_PREPARED`, copy `inclusion` into the clean bundle
input and put `observerRecordKey` in its `profilePlan`.
Review the `observerPreparationPin` byte count and SHA-256. Pass
`observerPreparation` unchanged to the [candidate command](purchase.md#build-a-clean-candidate-from-one-private-selection).
The version-2 line including its final LF must fit in 262,144 bytes.

Preparation checks the public commitments, request contents, envelope
encoding and validity interval length. It never imports a key or signs
anything. Attestation verification remains `NOT_ESTABLISHED`. The
separate acceptance preflight still checks the actual signature and
time window. The provider must independently reproduce the prepared
request in its store.

## Prepare Linux host values before building the profiles

Use the read-only host command inside the selected private Linux task.
It can collect the two values that depend on the machine before any
fixture, credential, TLS material or installed package is needed.
The task owner must first create the private spending and journal roots
under `SPV_TASK_SCRATCH`. Keep the spending directory empty.

Supply one reviewed JSON object on stdin. Pin its exact bytes, including
any trailing LF, before invoking the command. The limit is 262,144 bytes.

| Field | Selection |
| --- | --- |
| `version` | Integer `1` |
| `nodePath` | Absolute physical path to the selected, user-owned Linux Node executable |
| `spendingRoot`, `journalRoot` | Distinct absolute paths for the buyer spending and provider journal `allowedRoot` values |
| `reservedBytes` | Decimal string for the independently reviewed reservation |
| `maxDatabaseBytes` | Integer from 65,536 through 4,194,304 in multiples of 4,096 |

```sh
python3 -I -S -B qualification/api-credit-linux-acceptance.py \
  --prepare-host-inputs --selection-sha256 "$REVIEWED_HOST_SELECTION_SHA256" \
  < "$SPV_TASK_SCRATCH/host-selection.private.json"
```

Require exit zero and one `HOST_INPUTS_PREPARED` record with the selected
digest. Copy `filePolicy` into the buyer spending profile before deriving
the signer and journal profiles. Combine `runtimeBinaryPin` with the
original `nodePath` as `path` in the manifest selection's `node` object.
The receipt omits paths. Keep both the input and the receipt private.

The command checks task ownership, matching spending and journal devices
and stable directory identities around the ELF digest and space check.
The required capacity includes 10 GiB, the declared reservation, twice
the database limit and 65,536 bytes. This observation reserves no space.
Allow additional room for staging. Recheck the binary against the
independently selected distribution. Reading its header and digest cannot
establish a Node version. The candidate check still reads the actual files.

---

[← Grant, request and handoff planning](requests.md) · [Guide](../API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md) · [→ Candidate manifest and synthetic purchase](purchase.md)
