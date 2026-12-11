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
payload, recomputes the retained UserSend hash with the existing SDK 1.0.5
hash encoding, and derives the account header from the same block. The only
target is the payer's exact address, account height and block hash at
commitment index zero. Give the SPV observer a bundle with exactly one
commitment and retain the verifier's actual completion status. Treat both
the expectations JSON and the local report as private.

An SPV match can establish content inclusion under the accepted trust inputs.
Signature authentication, canonicality, consensus finality, balances, funding
acceptance, grant authority and service dispatch are separate decisions. The
builder only prepares expectations and neither invokes the verifier nor
consumes a report. Current checks use synthetic in-memory checkpoints. A
real observer/verifier run with the selected trust inputs remains an
acceptance step.
