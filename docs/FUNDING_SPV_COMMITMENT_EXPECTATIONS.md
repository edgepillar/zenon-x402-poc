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
