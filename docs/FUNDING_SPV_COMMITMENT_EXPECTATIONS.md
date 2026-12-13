# SPV expectations for an original funding payment

The x402-side builder prepares one retained-only `verify-commitment` query for
an existing Zenon funding original. Use the
[SPV query consumer contract](https://github.com/edgepillar/zenon-spv/blob/8cc35ce89cf0c88b5eb4983051755f570a568614/docs/query-report-consumer.md)
and the [reference observer](https://github.com/edgepillar/zenon-spv/blob/8cc35ce89cf0c88b5eb4983051755f570a568614/docs/block-observer.md)
from the reviewed SPV revision.

```js
import { buildFundingSpvCommitmentExpectations } from './src/zenon/funding-spv-commitment-expectations.js';

const expectations = buildFundingSpvCommitmentExpectations({
  serializedCheckpoint,
  expectedPins,
  selection: {
    chainProfile,
    contextFingerprint,
    verificationTip: { hash: tipHash, height: tipHeight },
    commitmentMomentumHeight,
    allowedTrustAssumptions,
  },
});
const expectationsJson = JSON.stringify(expectations);
```

Supply the canonical funding checkpoint and its separately retained original
pins. Select the chain profile, SPV context fingerprint, verification tip,
commitment height and allowed trust assumptions before inspecting any verifier
report. Independently establish that the selected SPV context, anchor and
active protocol profile belong to the same network and genesis as the x402
profile. The builder compares the x402 chain profile with the retained
requirements and carries the supplied SPV fingerprint through unchanged.
Heights must be positive, exact JavaScript integers. The commitment height
must follow the account block's acknowledged Momentum and lie at or before
the selected verification tip. The trust list must explicitly include
`TRUST_CONFIGURED_ANCHOR` and `TRUST_PERSISTED_STATE`. Add further assumptions
only when independently accepted. The SPV consumer checks the actual list for
the retained state and the target.

The builder checks the original empty-body `POST /funding` challenge and
payload. It derives the payment intent from the challenge resource and
accepted terms, matches it to the payload and block data, and recomputes
the retained UserSend hash with the existing SDK 1.0.5 hash encoding. The only
target is the payer's exact address, account height and block hash at
commitment index zero. Give the SPV observer a bundle with exactly one
commitment and retain the verifier's actual completion status. Treat both
the expectations JSON and the local report as private.

## Consume one owned observer invocation

`observeFundingSpvCommitment(input, runObserver)` accepts the same input as
the expectations builder. It calls the supplied process owner once with a
frozen selection containing `mode: 'LOCAL_RETAINED_ONLY'`, the fixed
`command`, the selected `contextFingerprint`, and `expectationsJson`. Use
those exact expectations bytes and context in the reviewed observer's local
proof-bundle invocation. The process owner supplies the selected binaries,
trust inputs, state, bundle and managed private directory. It captures the
same invocation's actual `exitCode` and `signal`, reports whether both output
streams reached EOF as `stdoutComplete` and `stderrComplete`, and returns
`stdout` as the complete UTF-8 summary with its trailing newline. Bound the
capture at 1,024 bytes of stdout before returning it. The bridge rejects a
failed process or an incomplete capture even if it contains a matched result.

The pinned SPV consumer checks the actual proof, target, tip and trust
contract. The x402 bridge compares the fixed local observer summary and its
one-target count, then associates the observation with the originally
selected target and no application authority. The summary omits target
identities, so the process owner must bind it to the exact invocation. A
saved or externally supplied success line cannot substitute for that capture.

A match establishes content inclusion under the accepted trust inputs.
Signature authentication, canonicality, consensus finality, balances,
funding acceptance, grant authority and service dispatch are separate
decisions. The application supplies the process owner. Current checks
exercise the bridge with synthetic in-memory checkpoints and captures.
An actual observer run with selected trust inputs remains open.

## Managed local bundle

The local observer is an optional qualification tool. The payment
application and the ordinary Linux acceptance mode do not select it.
To observe an existing commitment, use
`observeFundingSpvCommitmentFromLocalBundle(input, configuration)` on Linux
or macOS from an approved foreground task. Before starting the task's
command, register `funding-spv-expectations.json` in its private scratch
directory with mode `0600`. Write the exact UTF-8 bytes of
`JSON.stringify(buildFundingSpvCommitmentExpectations(input)) + '\n'`.
The owner compares the staged file with the same original immediately
before launch. The command leaves the registered file under storage
manager ownership.

The configuration requires `observer`, `verifier` and `consumer`, each
with an absolute `path` and independently reviewed `sha256`. Supply `path`,
`bytes` and `sha256` for each of `genesisConfig`, `protocolProfile`, `schedule`,
`state` and `bundle`. Use physical paths with stable, protected parent
directories. The selected `window`, `retainHeaders` and `childTimeoutMs`
complete the configuration. The selected window requires 6, 60 or 360
headers strictly after the commitment for `low`, `medium` or `high`,
respectively. The owner refuses a retention capacity that cannot meet the
selected depth or a target outside that capacity before opening any file.
A depth and capacity match still requires the actual header in the retained
state. See the pinned [SPV retention policy](https://github.com/edgepillar/zenon-spv/blob/8cc35ce89cf0c88b5eb4983051755f570a568614/docs/retention-policy.md).
The owner checks the reviewed byte length and
digest of each retained input. It compares the checked file identities before
and after the observer invocation and withholds the result if one changes.
It also checks the genesis chain identifier, height one, and hash against
the retained funding profile. For a checkpoint anchor, the generic observer
entry requires the caller to establish the chain and genesis relationship
independently. The local owner checks the observer binary before launch
and compares all three executable identities before and after the invocation.
The observer checks the verifier and consumer digests and applies the
selected trust and retention policy and the independent context pin. The
local owner also checks that the private staging directory keeps its device,
inode, ownership and mode. The observer may create and remove files there
during a successful invocation.

The bounded calls can supply the expected commitment Momentum hash from an
independently pinned input selection. When supplied, the local owner
matches that hash at the target height in the same pinned state used by the
SPV verifier and checks the retained tip. This reads the state as bounded JSON
within the existing 64 MiB input limit and adds no file or child process. The
existing verifier and consumer still interpret the proof. [Pinned state format](https://github.com/edgepillar/zenon-spv/blob/8cc35ce89cf0c88b5eb4983051755f570a568614/internal/verify/state_file.go)

The owner passes only the local bundle and fixed commitment command. It
caps each outer output stream at 1,024 bytes, captures the actual status
and stream completion, and rejects output returned after its execution
deadline. A caller can pass its remaining allowance to the observer
command using `maximumOpenMs`. Reading stdin, checking inputs and comparing
file identities count against that allowance on the command's monotonic
clock. An exhausted allowance prohibits launch. The observer process timeout
is capped by the time still available at launch. Retained input hashing and
pinned JSON reads check that allowance between chunks and stop processing
the file when it expires. The approved task owner provides the outer
deadline and process-group supervision for stalled I/O.
The sampled identity checks rely on the protected directories for
the full lifetime of the invocation. A refused or interrupted attempt reuses
no process result.
Current controls exercise the command selection in memory. Native
launch, pipe completion, and storage release remain unqualified.

### Qualification command

Use `node qualification/funding-spv-local-observer-cli.mjs` with one of
these arguments. Send a single private UTF-8 document on stdin, encoded as
`JSON.stringify(value) + '\n'`, up to 256 KiB.

With `maximumOpenMs`, both bundle commands accept the additional
`commitmentMomentumHash` field as a nonzero lowercase 64-digit hexadecimal
string. Their receipt digests cover the field when supplied. Select that hash
independently when matching a particular commitment Momentum. Without it,
the local owner does not compare the retained header to an expected hash
at the commitment height.

- `--prepare-expectations` reads the builder's `input` and returns the exact
  expectations bytes for the task owner to register privately.
- `--check-bundle` reads `{ input, configuration, maximumOpenMs }` with a
  required 1–120000 ms allowance. Use the same input and configuration selected
  for the observer. It checks the registered expectations against the original,
  the genesis anchor against the selected chain, the retained files against
  their length and digest pins, and all three executables against their digest
  pins. It also checks file identity and the owned scratch directory. The
  receipt binds the exact stdin bytes, reports nine checked file roles and
  carries `PINNED_LOCAL_BUNDLE_INPUTS_MATCH`, `nativeExecutions: 0` and
  `authority: "NONE"`. The command opens files read-only and starts no child.
  It leaves proof interpretation and inclusion to the separate observation.
- `--observe` reads `{ input, configuration }` and calls the local bundle
  observer under the managed task described above. Use the same `input`
  that produced the registered expectations. The command checks the returned
  context fingerprint, verification tip and entire selected target. The task
  owner retains the invocation and selected inputs with the observation.
  Success returns version 1, `CONTENT_INCLUSION_OBSERVED` and `authority: "NONE"`.
  Refusal exits with code 4 and a fixed diagnostic.
  The optional integer `maximumOpenMs` field in that document supplies an
  allowance of 1–120000 ms from command entry through result observation.
  With this field, the command returns version 2 and `inputSha256`, the
  SHA-256 of the exact stdin document including the terminating newline.
  The caller must compare the returned digest with its original input for
  that invocation before using the observation.

### Linux acceptance

The [retained funding variant](API_CREDIT_LINUX_ACCEPTANCE_HARNESS.md#clean-acceptance-with-retained-funding-spv)
requires a version 11 manifest with a pinned `fundingSpv` selection. Before
starting the observer, the runner compares the original transaction hash
and the commitment Momentum height and hash with the provider attestation.
It passes the remaining observation budget as `maximumOpenMs` and checks
the exact version 2 receipt, including the input digest. A matching receipt
does not authorize grant activation.
