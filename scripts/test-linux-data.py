"""Run offline Linux acceptance or recovery contract checks."""

import json
import os
import re
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
MAX_RECEIPT = 64 * 1024
MIN_EXCHANGE_CASES = 261
EXCHANGE = "qualification/api-credit-linux-acceptance-exchange.behavior.py"
NODE = ("node", "--no-addons", "--no-experimental-sqlite", "--permission",
        "--allow-fs-read=src", "--allow-fs-read=qualification")
# The source suites never evaluate the selected application modules.
DEMO_SOURCE = "test/service-credit-demo-source.test.js"
ISSUED_PROJECT = "test/issued-x402-project.test.mjs"
PACKAGE_LINK = "qualification/full-package-link.behavior.mjs"
PROVIDER_CLI = "test/issued-provider-cli-admission.test.mjs"
SPENDING_OWNER = "test/managed-spending-owner.test.mjs"
OBSERVER_OWNER = "test/managed-observer-owner.test.mjs"
JOURNAL_OWNER = "test/managed-journal-owner.test.mjs"
JOURNAL_REVISION = "test/managed-journal-revision.test.mjs"
LINK_OPTIONS = ("--experimental-vm-modules", "--allow-fs-read=scripts/x402-runtime-dependency-contract.mjs",
                "--allow-fs-read=package.json", "--allow-fs-read=package-lock.json")
# Only the VM linker reads these eight files. None is a test entry for this runner.
LINKED_TESTS = (
    *(f"test/official-x402-{name}-interop.test.js"
      for name in ("client", "client-resource-server", "http", "resource-server")),
    *(f"test/service-credit-zenon-{name}.test.js"
      for name in ("funding-intake-http-post-v1", "funding-post-v1-payer-recovery",
                   "intake-to-credit-offline", "https-funding-to-service-offline")),
)
SUITE_SOURCES = tuple("--allow-fs-read=" + path for path in LINKED_TESTS)
SOURCE_OPTIONS = LINK_OPTIONS + ("--allow-fs-read=test/helpers/service-credit-source-boundaries.js",)
DEMO_REFERENCES = ("--allow-fs-read=PROJECT_REFERENCE.md", "--allow-fs-read=SECURITY_REFERENCE.md",
                   "--allow-fs-read=docs/IMPLEMENTATION_PLAN.md")
READ_OPTIONS = {DEMO_SOURCE: SOURCE_OPTIONS + DEMO_REFERENCES,
                ISSUED_PROJECT: SOURCE_OPTIONS + ("--allow-fs-read=.github/workflows/package-smoke.yml",),
                PACKAGE_LINK: LINK_OPTIONS + SUITE_SOURCES,
                PROVIDER_CLI: ("--experimental-vm-modules",), SPENDING_OWNER: ("--experimental-vm-modules",),
                OBSERVER_OWNER: ("--experimental-vm-modules",), JOURNAL_OWNER: ("--experimental-vm-modules",),
                JOURNAL_REVISION: ("--experimental-vm-modules",)}
# Separate processes keep the in-memory database and file hooks local to each suite.
REPORTER = "scripts/recovery-data-reporter.mjs"
RECOVERY = {
    "test/api-credit-module-hooks.test.mjs": 4,
    "test/service-credit-close-tracing.test.js": 10,
    "test/service-credit-funding-close-tracing.test.js": 4,
    "test/service-credit-bounded-operation-drain.test.js": 20,
    "test/funding-client-admission.test.mjs": 45,
    "test/sqlite-database-open-state.test.mjs": 3,
    "test/payer-recovery-ownership.test.mjs": 47,
    "test/payer-transaction-reads.test.mjs": 32,
    "test/payer-v6-submission.test.mjs": 32,
    "test/payer-v6-funding-continuity.test.mjs": 19,
    "test/payer-v6-custody-history.test.mjs": 30,
    "test/service-credit-model.test.js": 160,
    "test/service-credit-model-async-callback-boundary.test.js": 2,
    "test/service-credit-model-cross-model-grant-boundary.test.js": 2,
    "test/service-credit-model-rejected-callback-promise.test.js": 2,
    "test/service-credit-model-succeeded-original-reserve-replay-callback-boundary.test.js": 1,
    "test/service-credit-model-unknown-reconciliation-denial-recovery-once.test.js": 2,
    "test/service-credit-sqlite-read-only-ownership.test.mjs": 34,
    "test/service-credit-ledger-writes.test.mjs": 72,
    DEMO_SOURCE: 9,
    ISSUED_PROJECT: 44,
    PACKAGE_LINK: 59,
    PROVIDER_CLI: 27,
    JOURNAL_OWNER: 4,
    JOURNAL_REVISION: 6,
    OBSERVER_OWNER: 5,
    SPENDING_OWNER: 11,
    "test/issued-x402-bridge.test.mjs": 7,
    "test/issued-provider-ledger-admission.test.mjs": 27,
    "qualification/service-credit-execution-contract.cases.mjs": 39,
    "test/service-credit-execution-recovery.test.mjs": 26,
    "test/service-credit-execution-preparation-transaction.test.mjs": 9,
    "test/zenon-funding-intake-official-read.test.mjs": 25,
    "test/original-funding-spending-inspection-transaction.test.mjs": 47,
    "test/buyer-command-outcome.test.mjs": 26,
    "test/service-credit-execution-preparation-owner.test.mjs": 18,
    "test/funding-spv-commitment-expectations.test.js": 71,
    "test/durable-integration-reporter.test.mjs": 11,
}
SUITES = {
    "acceptance": (68, "G1_LINUX_CLI_ACCEPTANCE_PREFLIGHT_DATA"),
    "ledger": (62, "G1_LINUX_LEDGER_ACCEPTANCE_DATA"),
    "recorded-result": (110, "G1_G2_RECORDED_RESULT_INSPECTION_DATA"),
    "recorded-funding": (105, "RECORDED_FUNDING_MEMORY"),
    "original-grant-inspection": (22, "G2_ORIGINAL_GRANT_INSPECTION_DATA"),
    "issued-original-grant-admission": (28, "G2_ISSUED_ORIGINAL_GRANT_ADMISSION_DATA"),
    "active-original-results": (25, "G2_ACTIVE_ORIGINAL_RESULTS_DATA"),
    "expired-funding-history": (28, "G1_G2_EXPIRED_FUNDING_HISTORY_DATA"),
    "response-provenance": (108, "G1_RECORDED_RESPONSE_PROVENANCE_DATA"),
    "budget": (139, "G1_LINUX_SPENDING_ACCEPTANCE_DATA"),
    "signer": (39, "G2_LINUX_SAME_OWNER_SIGNER_HISTORY_DATA"),
    "provider": (75, "G1_LINUX_PROVIDER_LIFECYCLE_SELECTION_DATA"),
    "negative": (40, "G1_LINUX_SERVICE_NEGATIVE_DATA"),
    "operator-channel": (90, "G1_OPERATOR_COMMAND_BYTE_BUDGET_DATA"),
    "purchase-window": (44, "G1_BUYER_PURCHASE_WINDOW_DATA"),
    "offer-refusal": (48, "G1_LINUX_PUBLIC_OFFER_REFUSAL_DATA"),
}
SUITE_FILES = {
    "original-grant-inspection": "qualification/original-grant-inspection.behavior.mjs",
    "issued-original-grant-admission": "qualification/issued-original-grant-admission.behavior.mjs",
    "active-original-results": "qualification/active-original-results.behavior.mjs",
    "expired-funding-history": "qualification/expired-funding-history.behavior.mjs",
    "operator-channel": "qualification/operator-command-byte-budget.behavior.mjs",
    "recorded-funding": "qualification/api-credit-recorded-funding.behavior.mjs",
    "recorded-result": "qualification/api-credit-recorded-result-inspection.behavior.mjs",
    "response-provenance": "qualification/recorded-response-provenance.behavior.mjs",
}
ZERO = ("failed", "nativeExecutions", "SDK", "SQLite", "keys", "signatures",
        "sockets", "nonceSearches", "nodeChildren", "actualPrepare")
REQUIRED = {
    "negative": {
        "linux-negative-sequence-requires-live-purchase-before-and-after-each-exchange",
        "linux-negative-sequence-accepts-the-last-live-millisecond",
        "linux-negative-sequence-stops-on-clock-rollback-or-unavailable-time",
        "linux-negative-sequence-keeps-uncertain-close-distinct-from-expiry",
    },
    "original-grant-inspection": {
        "original-grant-inspection-is-inert-and-takes-no-grant-or-payment-input",
        "original-grant-inspection-pending-exhausted-and-inflight-enter-no-history-reader",
        "original-grant-inspection-returns-existing-history-without-admission-or-dispatch",
        "original-grant-inspection-row-or-outcome-drift-cannot-return-old-success",
        "original-grant-inspection-lost-output-stays-held-without-automatic-read-or-admission",
    },
    "issued-original-grant-admission": {
        "original-grant-inspection-and-admission-join-funding-at-each-boundary",
        "original-grant-admission-refuses-an-unjoined-or-opaque-funding-read",
        "original-grant-admission-pending-exhausted-and-inflight-never-enter-lookup",
        "original-grant-admission-lost-admission-result-does-not-repeat",
        "original-grant-admission-exhausted-100-unit-grant-still-replays-without-unit-reset",
    },
    "active-original-results": {
        "active-original-results-rejects-new-request-ids-without-debit-or-execution",
        "active-original-results-reconstructed-success-replays-canonical-cache-with-no-new-effect",
        "active-original-results-cannot-upgrade-or-open-a-second-session",
        "active-original-results-provider-or-row-drift-stops-before-result-admission",
        "active-original-results-lost-command-output-never-enters-the-next-admission",
    },
    "ledger": {
        "deferred receipts must match the real product and both durable request histories",
        "buyer recovery binds both private frames to the prepare reply and independent commit",
        "buyer recovery rejects a different original, writer, trust root or query deadline",
        "grant recovery selection binds the original query before funding",
        "service recovery binds the original profile to one or one hundred private requests",
        "service recovery refuses foreign selectors and repeated originals even with fresh command IDs",
        "service recovery refuses torn frames, reply gaps, queued replays and extra output",
        "stopped service recovery accepts one exact final repeat without inferring a reply",
        "stopped recovery keeps interleaved replies on their original rows",
        "interleaved history refuses a changed repeat or a gap before the last original",
        "repeated service reads share the session command budget without consuming original slots",
        "lost buyer output after interleaved reads matches exactly 100 provider executions",
        "quarantined history selects the first loss and refuses a replay or a gap as a fresh execution",
        "held payer history binds an unanswered first request without counting a reply",
        "held payer history keeps issue order while matching one hundred originals by ID",
        "quarantine after interleaved reads still selects the unanswered last original",
        "a lost final service response distinguishes a pending cut from callback quarantine",
        "a quarantined grant identifies only its exact unanswered original without releasing custody",
        "a stopped buyer matches the held last original to its provider receipt with no new service call",
        "service recovery matches the retained result after submit-write interruption",
        "service recovery matches the retained result after replay-write interruption",
        "service recovery matches the retained result after repeat-write interruption",
        "lost funding reply finds the original grant without releasing the budget",
        "lost funding reply with no grant cannot start another payment",
        "lost funding reply matches a recorded provider grant without an HTTP lookup",
        "lost funding reply with no local provider grant preserves the original reservation",
        "ledger refuses a settlement for a different transaction after 100 successes",
        "ledger refuses another authority even with a matching settlement and grant",
        "ledger requires the selected verifier and confirmation policy for the same settlement",
        "ledger refuses a substituted resource binding shared by the offer and activation",
        "one-owned-read-brackets-original-and-two-distinct-funding-lookups-before-close",
    },
    "expired-funding-history": {
        *(f"buyer-expiry-history-preserves-obligation-with-{status}"
          for status in ("outcome_unknown", "attempt_fenced", "absent", "bound")),
        "buyer-expiry-history-refuses-swapped-command-outcome-or-authority",
        "buyer-expiry-history-checks-the-settlement-commitment-and-purchased-expiry-without-a-grant",
        "buyer-expiry-history-rechecks-checkpoint-query-and-recorded-grant-independently",
        "buyer-expiry-history-rejects-incomplete-unbounded-or-noncanonical-streams",
        "expired-funding-history-preserves-obligation-when-no-grant-was-recorded",
        "expired-funding-history-v1-original-keeps-the-existing-closed-grant-history-bytes",
        "expired-funding-history-refuses-a-repinned-receipt-for-another-transaction",
        "expired-funding-history-refuses-another-authority-generation-before-service-admission",
        "expired-funding-history-requires-the-canonical-authority-and-its-matching-digest",
        "expired-funding-history-memory-reconstruction-retains-identical-obligation-and-balances",
    },
    "purchase-window": {
        "a coherent expired offer stops before credentials without proving a changed public offer",
        "the buyer uses each matched absolute expiry without renewing the original offer",
        *(f"{reason} {case}" for reason in ("expiry", "loss of the service window") for case in (
            "while reading the credential clears it before the key lease",
            "during key acquisition closes the known key and withholds the session",
            "during custody readback stops at the inner binding and keeps the claimed operation held",
        )),
        "clock rollback before expiry cannot reopen the same purchase through a second binding",
        "invalid clock readings retire only the selected profile without coercion or an override",
        "an unreliable service clock blocks new work across bindings without suppressing history",
        "a full window already elapsed before reader entry needs no second wait",
        *(f"reader correction rechecks {change} before dispatch"
          for change in ("ready", "still early", "close", "expiry", "new record", "invalid clock")),
        *(f"reader wait rechecks {change} before service entry"
          for change in ("expiry", "early wake", "close", "changed transport", "new record")),
        "the fixed buyer stops at the 65th service request without reporting an uncertain dispatch",
        "an interrupted 65th submission remains uncertain even if the purchase just expired",
        "an inspection before the deadline refusal preserves all 64 completed requests",
        "an inspection cannot turn an interrupted submission into a deadline refusal",
        "an inspection alone cannot stand in for a completed service reply",
        *(f"{mode} {case}" for mode in ("DP", "non-DP") for case in (
            "shares the service window across 100 direct calls and a new reader",
            "refuses at expiry before recovery claim or spending, including after clock rollback",
            "retains an existing checkpoint at expiry but withholds the first funding post",
            "refuses at loss of the service window before recovery claim or spending, including after clock rollback",
            "retains an existing checkpoint at loss of the service window but withholds the first funding post",
            "admits the final millisecond and keeps exact recorded replay readable after expiry",
            "rechecks the purchase after a service miss and keeps recorded results readable",
            "retains an already admitted response when the purchase expires during execution",
        )),
    },
    "operator-channel": {
        "operator-funded-handoff-exact-channel-replays-the-first-of-100",
        "operator-funded-handoff-one-input-byte-short-keeps-bound",
        "operator-funded-handoff-one-output-byte-short-keeps-bound",
        "operator-funded-handoff-inspection-spends-the-last-command",
        "operator-funded-handoff-counts-intervening-output",
        "operator-funded-handoff-allows-inspection-with-spare-capacity",
        "operator-commit-room-exact-prefix-retains-once-and-submits",
        "operator-commit-room-short-input-keeps-the-prepare-reply",
        "operator-commit-room-short-output-keeps-the-prepare-reply",
        "operator-commit-room-inspection-consumes-a-required-command",
        "operator-commit-room-counts-inspection-replies-with-spare-commands",
        "operator-commit-room-spare-capacity-admits-after-inspection",
        "operator-window-paces-100-submissions-without-delaying-history",
        "operator-window-counts-elapsed-time-from-each-recorded-result",
        "operator-window-does-not-double-wait-after-the-50th-reply",
        "operator-window-close-cancels-before-command-admission",
        "operator-window-close-after-the-alarm-preserves-64-originals",
        "operator-window-cancel-keeps-the-service-prefix-across-inspection",
        "operator-window-cancel-requires-the-selected-grant",
        "operator-window-cancel-requires-confirmed-close",
        "operator-window-refuses-an-early-alarm-without-submission",
        *(f"operator-window-{mode}-before-command-admission"
          for mode in ("jitter", "early-twice", "stop-correction")),
        "operator-window-does-not-attach-a-foreign-grant-to-the-prefix",
        "operator-window-requires-confirmed-close-for-the-refused-prefix",
        "operator-window-refuses-a-clock-regression-before-submission",
        "operator-window-preserves-the-last-record-on-an-invalid-clock",
        "operator-window-does-not-charge-a-preexisting-record",
        "operator-window-accepts-the-exact-window-boundary",
        "operator-window-leaves-generic-sessions-unchanged",
        "operator-lost-submit-after-commit-keeps-the-earlier-reply-separate",
        "operator-lost-repeat-submit-reports-a-history-read",
        "operator-lost-result-write-preserves-the-new-service-record",
        "operator-withholds-unsupported-or-contradictory-service-failure-details",
        "operator-repeat-after-100-debits-checks-the-reply-budget-before-history",
        "operator-repeat-submit-uses-history-with-the-new-command-id",
        "operator-repeat-submitService-matches-stopped-history-after-100-requests",
        "operator-repeat-replayService-matches-stopped-history-after-100-requests",
        "operator-repeat-refuses-a-missing-or-aliased-history-method",
        "operator-repeat-rejects-changed-original-before-client-entry",
        "operator-repeat-checks-the-current-header-before-reading-history",
        "operator-repeat-with-lost-history-never-returns-the-earlier-reply",
        "operator-repeat-refuses-a-fresh-dispatch-receipt",
        "operator-explicit-replay-refuses-a-different-recorded-result",
        "operator-void-service-result-stops-the-next-command",
        "operator-byte-budget-selected-query-matches-the-nested-commit-encoder",
        "lookup-proof-line-and-total-are-required-before-credentials",
        "impossible-lookup-window-stops-before-credentials",
        "lookup-window-includes-close-but-keeps-the-handshake-inside-the-request",
        "lookup-proof-and-checkpoint-fit-before-reserving-the-original",
        "operator-byte-budget-counts-padded-ca-once-and-keeps-only-sizes",
        "operator-byte-budget-oversized-lookup-ca-stops-before-credentials",
        "operator-byte-budget-lookup-ca-and-checkpoint-combine-before-prepare",
        "operator-byte-budget-stops-before-the-hundredth-issued-debit-one-byte-short",
        "operator-byte-budget-checks-the-replay-before-reading-recorded-history",
        "operator-byte-budget-keeps-the-one-byte-result-floor-for-other-policies",
        "operator-byte-budget-short-prepare-reply-stops-before-reservation",
        "operator-byte-budget-ready-query-and-handoff-input-stop-before-reservation",
        "operator-byte-budget-checkpoint-output-stops-before-reservation",
        "operator-byte-budget-inspection-before-prepare-keeps-the-last-reply",
        "operator-byte-budget-spare-command-and-generic-session-both-preserve-prepare",
        "operator-byte-budget-exact-remaining-prefix-admits-once-with-pipelined-close",
        "operator-byte-budget-one-byte-short-of-handoff-and-service-input-stops-before-funding",
        "operator-byte-budget-one-byte-short-of-bound-and-service-output-stops-before-funding",
        "operator-byte-budget-an-inspection-cannot-consume-the-last-required-command",
        "operator-byte-budget-inspection-output-counts-even-with-spare-command-slots",
        "operator-byte-budget-generic-session-retains-its-independent-command-contract",
        "operator-byte-budget-counts-the-minimum-execute-grammar-including-replay",
        "operator-byte-budget-counts-the-selected-challenge-in-the-command-and-checkpoint-fields",
        "operator-byte-budget-issued-receipts-include-both-code-copies-and-replay",
        "operator-byte-budget-selected-limits-drive-the-actual-100-call-and-replay-data-session",
    },
    "offer-refusal": {
        "linux-preflight-serializes-only-the-expected-empty-journal-for-the-owner",
        "linux-preflight-separates-selection-and-observer-refusals-before-verification",
        "linux-preflight-numbers-the-query-and-100-service-proof-inputs-in-submission-order",
        "linux-rpc-observations-reproduce-all-four-routes-and-their-pins",
        "linux-rpc-planned-polls-reproduce-the-original-lookup-without-copying-the-block",
        "linux-rpc-planned-polls-preserve-order-and-count-the-last-confirmation-in-the-route-limit",
        "linux-rpc-planned-polls-refuse-mixed-results-and-inconsistent-confirmation",
        "linux-rpc-observations-preserve-pending-polls-up-to-the-route-limit",
        "linux-clean-poll-delays-must-fit-every-funding-deadline",
        "linux-rpc-observations-require-matching-frontiers-balances-and-inclusion",
        "linux-rpc-observations-reject-mixed-inputs-and-oversized-expansion",
        "linux-funding-frames-match-all-four-reviewed-exchanges-and-channel-totals",
        "linux-funding-frames-preserve-independent-pins-request-and-inclusion",
        "linux-funding-frames-check-buyer-and-provider-limits-before-returning-bytes",
        "linux-clean-bundle-reproduces-ten-profiles-and-the-complete-v2-receipt",
        "linux-clean-bundle-binds-declared-budgets-storage-and-observer",
        "linux-clean-bundle-requires-one-plan-and-100-ordered-headers",
        "linux-clean-bundle-never-adopts-supplied-derived-texts",
        "linux-clean-history-binds-all-100-originals-in-reader-order",
        "linux-issued-buyer-refuses-short-service-channel-before-credentials",
        "linux-clean-rpc-requires-room-for-the-included-settlement-journal",
        "linux-handoff-selection-binds-four-frames-and-the-same-stopped-provider",
        "linux-handoff-selection-requires-the-complete-unchanged-reference-before-slicing",
    },
    "acceptance": {
        "linux-replay-refuses-a-dispatch-capable-command-even-with-a-cache-reply",
        "linux-commit-reply-requires-the-original-hash-and-no-publication",
        "purchased-grant-description-binds-the-selected-provider-service-and-resource",
        "purchased-handoff-requires-the-grant-id-derived-from-activation-and-terms",
        "purchased-prepare-rejects-a-hash-that-disagrees-with-the-packet",
        "purchased-prepare-binds-the-initial-request-and-exact-challenge-before-reply",
        "purchased-prepare-refuses-another-payer-before-claiming-the-child",
        "purchased-prepare-checks-the-returned-headers-and-candidate-pins",
        "purchased-commit-still-requires-independent-pins-after-a-matching-prepare",
        "purchased-prepare-refuses-a-repinned-foreign-request-or-payment",
        "purchased-prepare-refuses-a-rehashed-user-send-for-other-terms",
        "purchased-prepare-checks-the-user-send-hash-before-returning-pins",
        "purchased-prepare-refuses-a-divergent-or-unstable-packet-transaction",
        "linux-buyer-withholds-candidate-pins-for-a-rehashed-wrong-amount",
        "purchased-prepare-refuses-unstable-pins-without-invoking-accessors",
        "linux-buyer-withholds-the-prepare-reply-for-another-original-context",
        "purchased-prepare-rejects-consistent-hash-fields-that-disagree-with-the-checkpoint",
        "purchased-commit-holds-the-retained-original-on-absent-or-foreign-readback",
        "linux-clean-history-keeps-client-reconciliation-with-a-cached-success",
        "linux-handoff-refusal-matches-the-non-dp-buyer-session-and-stops-before-lookup",
        "linux-handoff-refusal-requires-the-exact-clean-funding-exchange-first",
        "linux-payer-setup-creates-once-and-reopens-empty",
        "linux-payer-setup-registers-only-the-fresh-owner-file",
        "linux-payer-setup-rejects-occupied-or-unmatched-allocations-before-sqlite",
        "linux-payer-setup-bounds-the-one-use-owner-channel",
        "linux-payer-setup-refuses-unbound-input-before-create",
        "linux-payer-setup-closes-on-read-or-deadline-failure",
        "linux-payer-setup-withholds-receipt-on-uncertain-close",
    },
    "response-provenance": {
        "first-conflict-retains-identity-when-the-original-is-absent",
        "first-conflict-retains-identity-when-the-original-is-replaced",
        "first-conflict-retains-identity-when-the-original-is-unchanged",
        "first-conflict-cannot-mask-foreign-key",
        "first-conflict-cannot-mask-missing-response",
        "a-valid-but-different-original-after-dispatch-holds-the-owner",
        "issued-response-refuses-a-duplicate-after-first-conflict",
        "handoff-response-binding-drift-during-conflict",
        "explicit-replay-never-submits-an-absent-original",
        "explicit-replay-after-rebind-holds-on-a-missing-original",
        "handoff-response-foreign-grant-cannot-consult-an-empty-reader",
        "handoff-response-binding-drift-during-empty-read",
        "handoff-response-binding-drift-during-replay",
        "handoff-response-accessor-binding-withholds-first-lookup",
        "handoff-response-failed-restoration-cannot-supply-a-binding",
        "handoff-response-retains-the-detached-selection-without-exposing-it",
        "purchase-response-rejects-other-payment-header-on-first-readback",
        "purchase-response-rejects-other-payment-header-on-first-rebound-replay",
        "purchase-response-rejects-other-challenge-on-first-readback",
        "purchase-response-rejects-other-capacity-on-first-readback",
        "purchase-response-rejects-payment-drift-across-requests-on-readback",
        "purchase-response-rejects-revision-drift-across-requests-on-readback",
        "purchase-response-rejects-other-challenge-on-first-rebound-replay",
        "purchase-response-rejects-other-capacity-on-first-rebound-replay",
        "purchase-response-rejects-payment-drift-across-requests-on-rebound-replay",
        "purchase-response-rejects-revision-drift-across-requests-on-rebound-replay",
        *(f"issued-handoff-{mode}-{used}-consumed-{held}-held"
          for mode in ("dp", "non-dp") for used, held in ((99, 0), (99, 1), (100, 0))),
        "issued-handoff-cannot-apply-a-partial-balance-to-an-unrecognized-reader",
        "issued-handoff-budget-is-local-to-one-reader-family",
        "issued-response-rejects-a-reused-receipt-on-fresh-readback",
        "issued-response-refuses-a-duplicate-across-two-replayed-originals",
        "issued-response-requires-canonical-execution-receipt-codes",
        "issued-response-preserves-100-distinct-receipts-and-exact-replays",
        "issued-response-stops-at-100-units-with-spare-custody",
        "issued-response-stops-at-101-units-with-spare-custody",
        "issued-response-spare-units-never-expand-custody",
        "issued-response-counts-rebound-history-and-a-conflicting-original-once",
        "issued-response-command-stops-before-extra-dispatch-and-keeps-the-exact-replay",
        "issued-response-recovers-100-originals-after-status-reads-and-a-refusal",
        "issued-response-command-recovers-full-custody-with-one-unit-left",
        "issued-response-service-starts-survive-rebinding-and-preserve-replay",
        "issued-response-live-readers-enforce-one-purchase-across-100-calls",
        "live-input-exact-replay-at-full-capacity-across-readers",
        "live-input-first-conflict-does-not-select-a-header-for-stored-history",
        "live-input-missing-history-takes-priority-over-caller-conflict",
        "live-input-captures-the-submitted-value-before-caller-mutation",
        "issued-response-first-missing-row-after-rebind-cannot-start-again",
        "issued-response-receipts-remain-distinct-between-live-readers",
        "issued-response-live-readers-share-one-inflight-call-and-close",
        "issued-response-binding-cannot-replace-profile-or-reader",
        "issued-response-independent-buyers-isolate-identical-receipts",
        "issued-response-first-conflict-on-stored-history-binds-all-readers",
        "issued-response-close-from-another-reader-cannot-publish-a-late-result",
        "issued-response-transport-activity-during-a-miss-stops-admission",
        "issued-response-unaccounted-start-cannot-certify-transport-exhaustion",
        "issued-response-unaccounted-start-stops-before-spending-spare-capacity",
        "issued-response-unaccounted-start-blocks-replay-after-100-originals",
        "issued-response-first-observed-starts-survive-rebinding-without-reset",
        "issued-response-command-holds-after-start-gap-before-hundredth-request",
        "issued-response-invalid-start-count-cannot-confirm-a-refusal",
        "issued-response-fresh-result-needs-one-start-and-replay-needs-none",
        "issued-response-command-stops-at-transport-limit-with-spare-units-and-custody",
        "generic-response-retains-shared-non-receipt-result-codes",
        "response-provenance-full-grant-replays-every-original-after-rebind-without-new-work",
        "response-provenance-input-conflict-keeps-the-unchanged-original-replay-available",
        "response-provenance-missing-row-after-readback-cannot-resubmit",
        "response-provenance-missing-row-after-replay-cannot-resubmit",
        "response-provenance-consistent-replacement-of-observed-challenge-holds-owner",
        "response-provenance-consistent-replacement-of-observed-original-holds-owner",
        "response-provenance-consistent-replacement-of-observed-limit-holds-owner",
        "response-provenance-full-history-keeps-the-first-replay-without-eviction",
    },
    "provider": {
        "provider-startup-decodes-the-same-reviewed-public-profile",
        "provider-startup-distinguishes-decoder-failure-from-empty-or-invalid-utf8",
        "provider-startup-diagnostic-keeps-held-and-requires-a-decoder-observation",
        "provider-recovered-grant-replies-fit-at-the-exact-wire-boundary",
        "provider-short-grant-replies-consume-no-read-or-admission-attempt",
        "provider-recovered-read-charges-only-the-actual-bytes-before-admission",
        "provider-recovered-reply-refusal-preserves-close-and-write-uncertainty",
        "provider-close-fits-the-actual-hundred-receipt-digest-after-status-replies",
        "provider-status-output-refusal-stops-before-the-next-operation",
        "provider-reply-budget-does-not-clear-uncertain-close-or-write-results",
        "provider-close-counts-callbacks-including-duplicate-receipts-in-wire-order",
        "provider-close-cannot-certify-a-failed-or-malformed-receipt",
        "provider-close-rechecks-late-execution-across-reply-and-channel-close",
        "provider-control-sizing-keeps-the-expired-receipt-contract-closed",
        "fresh-provider-reserves-startup-and-late-funding-before-tls-but-recovery-does-not",
        "provider-control-delivers-the-largest-expired-receipt-followed-by-eof",
        "provider-control-declines-long-activation-before-entry-one-byte-short",
        "provider-resume-reserves-the-longest-reply-before-observing-the-original",
        "provider-resume-charges-actual-pending-bytes-and-fits-exhaustion-exactly",
        "provider-resume-preserves-unknown-close-and-write-outcomes",
        "provider-journal-reserves-first-recovery-before-recording-a-result",
        "provider-journal-reserves-reconciliation-before-spending-an-observation",
        "provider-journal-preserves-unknown-write-and-close-outcomes",
        "provider-journal-refuses-foreign-and-reused-reply-budgets",
        "provider-control-charges-the-prior-resume-reply-before-activation",
        "provider-control-limits-fit-the-complete-start-activate-close-transcript",
        "fresh-provider-refuses-impossible-receipt-storage-without-blocking-recovery",
        "fresh-provider-requires-an-execution-slot-for-each-offered-unit",
        "fresh-provider-sizes-the-last-purchased-receipt-before-tls",
        "fresh-provider-reserves-the-included-journal-before-tls",
        "fresh-provider-requires-the-initial-journal-even-with-no-active-records",
        "fresh-provider-bootstrap-checks-funding-and-lookup-limits-before-tls",
        "provider-preflight-budgets-the-lookup-target-before-funding",
        "linux-provider-replays-the-original-buyer-block-at-the-first-confirmation-threshold",
        "linux-observer-prepares-exact-replies-and-pins-without-attesting",
        "linux-observer-derives-revisions-from-each-applied-reply",
        "linux-observer-refuses-drift-even-with-recomputed-request-digests",
        "linux-observer-requires-bounded-canonical-data-and-the-independent-envelope",
        "handoff-refusal-requires-the-selected-startup-ledger-and-one-settled-intake",
        "handoff-refusal-withholds-observation-on-drift-unknown-close-or-pending-intake",
    },
    "budget": {
        "one-grant-100-request-and-exact-replay-command-flow-joins-the-spending-file-close-owner",
        "spending-owner-epoch-change-at-prepare-completion-preserves-the-original",
        "spending-owner-peer-observation-at-prepare-completion-preserves-the-original",
        "spending-owner-writer-contention-at-prepare-completion-preserves-the-original",
        "close-during-the-completion-epoch-check-cannot-publish-or-release",
        "a-late-asynchronous-epoch-receipt-cannot-release-the-reservation",
        "completion-check-retains-exclusive-admission-through-its-last-file-view",
        "lost-application-epoch-after-funding-preserves-unknown-and-the-earlier-commit-reply",
        "lost-application-epoch-after-funding-preserves-spent-and-the-earlier-commit-reply",
        "post-service-epoch-refusal-stops-the-command-stream-after-one-debit",
        "post-replay-epoch-refusal-stops-the-command-stream-after-one-debit",
        *(f"owner-change-during-{stage}-withholds-completion-without-redispatch"
          for stage in ("prepare", "commit", "funding", "handoff", "service", "replay")),
        "an-observation-after-midnight-cannot-move-the-recorded-day-of-a-sole-spend",
        "single-original-admits-one-bound-and-keeps-service-available",
        "single-original-withholds-prepare-result-on-unknown",
        "single-original-withholds-prepare-result-on-spent",
        "single-original-withholds-prepare-result-on-read-error",
        "single-original-withholds-prepare-result-on-close",
        "single-original-withholds-commit-result-on-unknown",
        "single-original-withholds-commit-result-on-spent",
        "single-original-withholds-commit-result-on-read-error",
        "single-original-withholds-commit-result-on-close",
        "single-original-refuses-submit-before-the-commit-day",
        "single-original-rollback-after-submit-cannot-reuse-the-daily-limit",
        "single-original-close-during-rollback-keeps-the-reservation",
        "single-original-bound-across-midnight-charges-the-observation-day",
        "single-original-two-owners-sharing-an-empty-budget-prepare-only-once",
        "matching-bound-after-clock-rollback-keeps-exposure-and-blocks-service",
        "exact-original-bound-keeps-normal-handoff-and-service-available",
        "single-original-submit-requires-a-matched-local-readback",
        "single-original-readback-cannot-be-committed-twice",
        "single-original-readback-refuses-foreign-hash",
        "single-original-readback-refuses-missing-hash",
        "single-original-readback-refuses-wrong-phase",
        "single-original-readback-never-invokes-the-hash-getter",
        "late-local-readback-after-close-cannot-release-the-original",
        "foreign-bound-hash-retains-unknown-budget-and-no-service",
        "matching-bound-after-close-cannot-upgrade-local-or-budget-state",
        "single-original-refuses-commit-on-unknown",
        "single-original-refuses-submit-on-unknown",
        "single-original-refuses-submit-after-peer-replaces-the-unresolved-original",
        "single-original-unknown-blocks-another-payment-and-request",
        "single-original-retains-the-final-compare-and-swap-after-child-entry",
    },
    "signer": {
        "buyer-existing-budget-retains-the-selected-grant-query-across-unknown",
        "buyer-existing-budget-requires-the-same-owner-revision-and-file-policy",
        "linux-signer-historical-observation-is-stable-across-different-current-days",
        "linux-signer-both-ledger-probes-read-spent-history-under-a-declared-writer-reservation",
        "linux-signer-stopped-history-refuses-changed-context-or-grant-at-the-same-budget-revision",
        "linux-signer-spending-writer-rechecks-the-query-before-marking-a-reservation-spent",
        "linux-signer-active-owner-binds-each-write-before-the-budget-advances",
        "linux-signer-active-owner-allows-only-the-original-intent-to-complete-between-reads",
        "linux-signer-active-owner-rereads-both-tables-on-each-of-100-service-guards",
        "linux-signer-active-owner-holds-on-spent-history-drift-after-open-or-commit",
        "linux-signer-a-later-budget-cannot-reopen-a-spent-original-or-move-its-spend-day",
    },
    "recorded-funding": {
        "complete grant history rejects unexplained consumption or reservations",
        "a provider miss cannot hide a surplus on the two recorded requests",
        "a released final request cannot leave an extra unit held after 99 receipts",
        "grant coverage requires one stable count within the selected provider limit",
        "funding preflight preserves exact private headers without a reader or enumerable fields",
        "a single recorded request checks the retained funding block before opening either store",
        "a missing service history cannot skip the retained funding check",
        "a held result checks its payment before reading quarantine",
        "payer and grant recovery both check the retained transaction hash before reading history",
        "a matching block hash cannot substitute different funding terms or payment intent",
        "recovery requires the recorded signed block shape and the purchased holder",
        "issued comparison matches serial callback order across a stopped batch without exposing receipts",
        "local provider read matches one or one hundred stopped receipts without granting authority",
        "local issued history requires its own control pair and exact original funding",
        "local issued history refuses a stale balance, partial inspection or changed callback order",
        "provider close requires the original command ID and one exact closed result",
        "counts alone cannot hide reordered callbacks or a changed final cache entry",
        "measured comparison requires bound funding, complete consumption and a single stopped batch",
        "recovery releases a prepared request and keeps a fenced request held",
        "an underfunded pending or uncertain reservation withholds earlier successes",
        "issued history keeps the final unit held after 99 receipts and a fenced interruption",
        "a missing funding snapshot on a request miss withholds earlier hits",
        "a miss or unresolved outcome without its own evidence withholds earlier results",
        "a same-revision miss preserves its position between two cache hits",
        "a purchased history comparison requires matching spending terms and payment limit",
        "a substituted spending file is refused before the first recovery callback",
        "the original amount may equal or fall below the spending cap",
        "single inspection accepts a partial selection with a multi-unit charge",
        "single inspection checks charged units against consumed credit",
        "single cache-only inspection requires conserved grant balances",
        "single inspection withholds a receipt linked to a different issued execution",
        "paired checkpoint reads preserve the standalone result for hits and lost replies",
        "paired checkpoint reads require all independent pins and exact bytes before lookup",
        "only a stopped reader can join two fresh committed reads to the same checkpoint",
        "paired read checks checkpoint and unrelated custody on both sides of the provider query",
        "failed final checkpoint commit withholds both a hit and a miss without retry",
        "history command admits only distinct descriptors and no wallet input",
        "history envelope rejects malformed final selections before either open",
        "history channel requires a single complete line and EOF before inspection",
        "history output refuses reordered partial and altered results before writing",
        "a stopped history command cannot release a completed batch",
        "comparison accepts one canonical batch without mixing detached results",
        "fixed history admits the full list before module loading and captures it once",
        "fixed history preserves all 100 admission refusals through a single reader",
        "expiration during the admission pause closes without reading original 65",
        "history stays in one admission window through read 64",
        "history counts work within the admission window before read 65",
        "history with a covered window still yields for a stop",
        "history refuses an early timer before read 65",
        "history completes the original window after a short wake",
        "history refuses a second short wake without another read",
        "history cannot extend a stopped window with a correction",
        "history refuses a stalled or unreliable correction clock",
        "history checks one payment per inspection and derives terms only for a provider hit",
        "history checks the entire selection before either open",
        "history captures order before opening and skips a missing local original",
        "history withholds earlier results when the provider revision changes",
        "contradictory funding status and ambiguity stop the first lookup",
        "a latched bound payment stays uncertain even with a recorded response",
        "one stopped history cannot cross payer funding revisions even after response loss",
        "a refused lookup still binds the stopped payer before the next provider query",
        "a missing original never erases an earlier payer observation",
        "a retired reader on the last original withholds the complete history",
        "an unknown provider status on the last original withholds the complete history",
        "history checks funding again and stops before the next original on mismatch",
        "the first funding hit requires the original activation and grant identity",
        "an internally consistent grant for a different settlement withholds the entire history",
        "history rejects grant and offer drift at the same revision without calling accessors",
        "history derives one target and checks all 100 originals including a lost response",
        "history rejects changed activation terms after a matching result",
        "history rejects a repeated execution across distinct originals",
        "history binds each issued success to its own execution",
        "history counts charged units and allows a subset of consumed credit",
        "history requires conserved balances at one provider revision",
        "history stops on expiry and rechecks ownership after both closes",
        "history refuses publication if backend close is unconfirmed",
        "a hundred distinct issued receipts compare without releasing private values",
        "a lost last response remains a cache observation even when totals agree",
        "missing originals and unresolved inspections retain held units and payer ambiguity",
        "unequal snapshot counts never authorize compensation or another dispatch",
        "every result requires its selected position and the purchased recorded grant",
        "duplicate originals and substituted or repeated issued receipts are refused",
        "inspection authority status and local response contracts remain closed",
        "only one bounded selection and one inspection per request are admitted",
        "service frames keep strict canonical boundaries separate from the funding command",
        "matched", "lost response", "different amount", "receipt revision changed",
        "first result after 100 requests", "last response lost after 100 requests", "payer response disappeared",
        "unknown funding stays unresolved with an active grant",
        "fenced funding retains EXPIRED balances",
        "fenced funding retains REVOKED balances",
        "a recorded grant does not replace a missing payer checkpoint",
        "bound funding does not manufacture a missing grant",
        "both observations require the retained payment bytes and route",
        "an internally consistent foreign funding query cannot replace the selected one",
        "matching query digests cannot override the checkpoint amount",
        "matching grant and query versions cannot replace the purchased offer",
        "purchased recovery and offline comparison reject inconsistent grant and activation IDs",
        "grant units and expiry must match the purchase and balance",
        "a missing close or added authority withholds the comparison",
        "comparison requires the purchased profile and exactly three bounded canonical frames",
    },
    "recorded-result": {
        "recorded-inspection-refuses-charges-on-an-empty-grant-history",
        "recorded-inspection-withholds-an-unknown-charge-without-enough-held-units",
        "recorded-inspection-checks-legacy-charges-even-without-an-execution-or-result",
        "recorded-inspection-sums-selected-reservations-without-counting-omitted-rows",
        "recorded-inspection-checks-dispatch-before-funding-without-a-cached-result",
        "recorded-inspection-withholds-uncached-observations-for-different-payment",
        "recorded-inspection-withholds-uncached-observations-for-different-offer-version",
        "recorded-inspection-withholds-a-request-miss-at-a-different-funding-revision",
        "recorded-inspection-distinguishes-snapshot-misses-from-admission-refusals",
        "recorded-inspection-binds-unresolved-and-released-requests-to-the-original-charge",
        "recorded-inspection-withholds-a-different-execution-under-the-same-grant",
        "recorded-inspection-reconciles-only-matching-pending-or-unsupported-executions",
        "execution-binding-unknown-backend-rejects-request-accessor-without-getter-entry",
        "result-commitment-unknown-history-rejects-accessor-without-getter-entry",
        "recorded-inspection-withholds-an-unbound-unknown-outcome-before-output",
        "recorded-inspection-withholds-unknown-provider-status-before-writing",
        "recorded-and-redacted-inspections-share-the-provider-status-contract",
        "recorded-inspection-requires-a-provider-read-exactly-when-the-original-exists",
        "recorded-inspection-rejects-a-rebuilt-intent-with-another-challenge-header",
        "recorded-inspection-rejects-a-rebuilt-intent-with-another-payment-header",
        "recorded-inspection-rejects-a-rebuilt-intent-with-another-custody-policy",
        "recorded-inspection-lost-response-requires-the-original-dispatch-revision",
        "recorded-inspection-lost-response-requires-consistent-dispatch-status",
        "recorded-inspection-coordinator-withholds-output-on-dispatch-mismatch",
        "recorded-inspection-refuses-a-consistent-receipt-for-different-payment",
        "recorded-inspection-refuses-a-consistent-receipt-for-different-settlement",
        "recorded-inspection-refuses-a-consistent-receipt-for-different-offer-version",
        "recorded-inspection-refuses-a-consistent-receipt-for-different-cost-policy",
        "recorded-inspection-requires-the-same-provider-revision-for-the-receipt-and-funding",
        "recorded-inspection-coordinator-withholds-output-on-funding-mismatch",
        "recorded-inspection-holds-an-unconfirmed-funding-read-without-closing-its-store",
        "recorded-inspection-exhausted-100-request-reference-reconstruction-returns-one-cache-with-no-new-debit",
    },
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def unique_object(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "duplicate JSON member")
    return result


def invalid_constant(_):
    raise ValueError("non-JSON number")


def receipt(command):
    # Keep launcher options and caches from the caller out of these checks.
    environment = {key: os.environ[key] for key in ("PATH", "LANG") if key in os.environ}
    with subprocess.Popen(command, cwd=ROOT, env=environment, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE) as child:
        raw = child.stdout.read(MAX_RECEIPT + 1)
        require(len(raw) <= MAX_RECEIPT, "receipt exceeded 64 KiB")
    require(child.returncode == 0, f"producer exited with status {child.returncode}")
    try:
        result = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=invalid_constant)
    except (ValueError, RecursionError) as error:
        raise ValueError("invalid JSON receipt") from error
    require(type(result) is dict, "expected a receipt object")
    return result


def validate_plan(plan):
    require(plan.get("result") == "PLAN_ONLY_NOT_EXECUTED"
            and plan.get("profileId") == "p0-current-p2-capacity-node24-v3"
            and type(plan.get("node")) is str and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", plan["node"])
            and plan.get("executionRuntime") == "24.19.0"
            and type(plan.get("sourceFiles")) is int and plan["sourceFiles"] == 22
            and type(plan.get("selectedCases")) is int and plan["selectedCases"] == 108
            and plan.get("installedDependencies") is False, "capacity plan mismatch")


def validate_data(name, result):
    minimum, label = SUITES[name]
    require(result.get("qualification") == label, "wrong qualification")
    zero = ZERO + (("pythonHarnessExecutions", "installedSDKOrCoreEvaluation") if name == "provider" else ())
    if name in ("original-grant-inspection", "issued-original-grant-admission", "active-original-results"):
        zero += ("payouts",)
        require(result.get("modelStateReconstruction") is True
                and all(result.get(k) == "NOT_ESTABLISHED"
                        for k in ("nativePersistence", "nativeFreshProcess", "physicalRelease", "LinuxAcceptance")),
                f"wrong {name} reconstruction scope")
        if name == "issued-original-grant-admission":
            require(result.get("storeSessionListenerAndProofPorts") == "DECLARED_DATA_ONLY"
                    and result.get("actualLocalAdmissionOwnerRecordedProviderAndReferenceLedger") is True
                    and result.get("activationMetadata") == "UNAUTHENTICATED_TRUSTED_RECORD_DATA"
                    and result.get("exhausted100UnitReplay") is True
                    and result.get("externalOwnerFencing") == "NOT_ESTABLISHED",
                    "wrong original grant admission scope")
        else:
            require(result.get("operationalPorts") == "DECLARED_MEMORY_ONLY", f"wrong {name} ports")
        if name == "active-original-results":
            require(result.get("activationMetadata") == "SYNTHETIC_UNAUTHENTICATED"
                    and result.get("native100CallScenario") == "NOT_ESTABLISHED",
                    "wrong active original results scope")
    if name in ("ledger", "budget"):
        expected = ("DECLARED_MEMORY_MODEL_AND_EXECUTION_CONTRACT" if name == "ledger"
                    else "DECLARED_MEMORY_SPENDING_JOURNAL_AND_LEDGER")
        require(result.get("fixtureProvenance") == expected
                and result.get("LinuxAcceptance") == "NOT_ESTABLISHED"
                and result.get("G1") == result.get("G2") == "OPEN", f"wrong {name} scope")
    if name == "expired-funding-history":
        zero += ("payouts",)
        require(result.get("ports") == "DECLARED_MEMORY_ONLY" and result.get("G1G2") == "OPEN"
                and all(result.get(k) == "NOT_ESTABLISHED"
                        for k in ("nativePersistence", "nativeFreshProcess", "physicalRelease", "LinuxAcceptance")),
                "wrong expired funding history scope")
    if name == "recorded-funding":
        require(result.get("pairedStoresWithMemoryPortsOnly") is True
                and result.get("nativeReopenAcceptance") == "NOT_ESTABLISHED",
                "wrong recorded funding scope")
    if name == "purchase-window":
        zero += ("payouts",)
        require(result.get("syntheticClock") is True and result.get("nativeAcceptance") == "NOT_ESTABLISHED",
                "wrong purchase clock scope")
    if name == "operator-channel":
        zero += ("payouts",)
        require(result.get("actualBootstrapCoordinatorCodecChannelAndReferenceProduct") is True
                and result.get("declaredCredentialFundingGrantHistoryAndNativePortsOnly") is True
                and result.get("floorIsNecessaryNotSufficientForAcceptance") is True
                and type(result.get("referenceServiceRequests")) is int and result["referenceServiceRequests"] == 100
                and result.get("nativeAdaptersExecuted") is False
                and result.get("nativeHundredCallAcceptance") == result.get("fullG1") == "NOT_ESTABLISHED",
                "wrong buyer channel scope")
    if name == "response-provenance":
        zero += ("payouts",)
        require(result.get("actualProductLifecycleAndOriginalIntentByteContracts") is True
                and result.get("declaredMemoryHistoryFileFundingAndNativePortsOnly") is True
                and result.get("nativeAdaptersExecuted") is False
                and all(result.get(k) == "NOT_ESTABLISHED" for k in ("nativePersistence", "fullG1", "fullG2")),
                "wrong response provenance scope")
    for field in zero:
        require(type(result.get(field)) is int and result[field] == 0, f"expected zero {field}")
    count, cases = result.get("passed"), result.get("cases")
    require(type(count) is int and count >= minimum and type(cases) is list and len(cases) == count,
            "incomplete case count")
    seen = set()
    for index, case in enumerate(cases, 1):
        require(type(case) is dict and set(case) == {"id", "status"} and case["status"] == "PASS"
                and type(case["id"]) is str and case["id"].strip() and case["id"] not in seen,
                f"invalid or duplicate case at index {index}")
        seen.add(case["id"])
    require(seen.issuperset(REQUIRED.get(name, ())), "missing required case")
    return count


def validate_recovery(path, result):
    counts = result.get("counts")
    require(result.get("file") == path and result.get("success") is True and type(counts) is dict,
            "wrong or unsuccessful recovery suite")
    total = counts.get("tests")
    require(type(total) is int and total >= RECOVERY[path]
            and type(counts.get("passed")) is int and counts["passed"] == total,
            "incomplete recovery test count")
    for field in ("failed", "skipped", "cancelled", "todo"):
        require(type(counts.get(field)) is int and counts[field] == 0, f"expected zero {field}")
    return total


def validate_exchange(result):
    require(set(result) == {"scope", "cases", "passed", "nativeExecutions"}
            and result["scope"] == "SIMULATED_TRANSCRIPT" and result["passed"] is True
            and type(result["cases"]) is int and result["cases"] >= MIN_EXCHANGE_CASES
            and type(result["nativeExecutions"]) is int and result["nativeExecutions"] == 0,
            "incomplete simulated exchange")
    return result["cases"]


def selected_tree():
    # Reuse the same clean-tree and ordered PR parent checks as the individual groups.
    names = ("PATH", "LANG", "SOURCE_REVISION", "VERIFY_PR_PARENTS", "PR_BASE_REVISION", "PR_HEAD_REVISION")
    check = subprocess.run(("bash", "scripts/test-offline-integration.sh", "source-tree"), cwd=ROOT,
                           env={key: os.environ[key] for key in names if key in os.environ},
                           stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, timeout=30)
    require(check.returncode == 0 and re.fullmatch(rb"[0-9a-f]{40}\n", check.stdout), "checkout mismatch")
    return check.stdout[:-1].decode("ascii")


def integration_source(revision):
    # Candidate checks deliberately allow intermediate changes. A merge must
    # also carry a matching committed observation of the same source set.
    verifier = ("node", "--no-addons", "--no-experimental-sqlite", "scripts/check-current-api-credit-baseline.mjs")
    candidate = receipt((*verifier, "--check-candidate", revision))
    require(candidate.get("status") == "CANDIDATE_INPUTS_MATCH"
            and candidate.get("templateCommit") == candidate.get("sourceBaseline") == revision
            and candidate.get("publicationRefreshRequired") is False, "candidate needs review or refresh")
    published = receipt((*verifier, revision))
    require(published.get("observationCommit") == revision
            and published.get("baselineStatus") == "BASELINE_INPUTS_MATCH"
            and published.get("observationStatus") == "OBSERVATION_INPUTS_MATCH",
            "committed observation mismatch")
    baseline = published.get("sourceBaseline")
    require(type(baseline) is str and re.fullmatch("[0-9a-f]{40}", baseline), "invalid observation baseline")
    require(all(row.get("productAcceptance") == "NOT_ESTABLISHED"
                and all(type(row.get(key)) is int and row[key] == 0
                        for key in ("applicationProgramsExecuted", "packageSourceFilesRead", "filesWritten"))
                for row in (candidate, published)), "unexpected source verification scope")
    count = candidate.get("matchedInputs")
    require(type(count) is int and count > 0 and all(
        type(row.get(key)) is int and row[key] == count
        for row in (candidate, published) for key in ("matchedInputs", "attemptedInputs")
    ), "incomplete source comparison")
    for field, expected in (("profileSha256", "templateManifestSha256"), ("sourceSetSha256", "sourceSetSha256")):
        digest = published.get(field)
        require(type(digest) is str and re.fullmatch("[0-9a-f]{64}", digest)
                and candidate.get(expected) == digest, "source digest mismatch")
    return {"revision": revision, "sourceBaseline": baseline, "matchedInputs": count,
            "sourceSetSha256": published["sourceSetSha256"],
            "observationSha256": published["profileSha256"]}


def linux_entry(stage):
    return SUITE_FILES.get(stage, f"qualification/api-credit-linux-{stage}.behavior.mjs")


def list_suites():
    """Show entry points and lower bounds without starting any producer."""
    print("selection\tminimum_cases\tpath")
    for path, minimum in RECOVERY.items():
        print(f"recovery\t{minimum}\t{path}")
    for stage, (minimum, _) in SUITES.items():
        print(f"linux-data\t{minimum}\t{linux_entry(stage)}")
    print(f"simulated-exchange\t{MIN_EXCHANGE_CASES}\t{EXCHANGE}")
    for path in LINKED_TESTS:
        print(f"source-only\t\t{path}")


def run_group(recovery, exchange):
    results = {}
    extra = {}
    try:
        if recovery:
            for stage in RECOVERY:
                options = READ_OPTIONS.get(stage, ())
                command = (*NODE, *options, f"--allow-fs-read={stage}", f"--allow-fs-read={REPORTER}",
                           f"--test-reporter=./{REPORTER}", stage)
                results[stage] = validate_recovery(stage, receipt(command))
        else:
            for stage in SUITES:
                path = linux_entry(stage)
                # Exercise late Promise tracking across the complete buyer ledger session.
                options = ("--no-async-context-frame",) if stage == "ledger" else ()
                results[stage] = validate_data(stage, receipt((*NODE, *options, path)))
        if exchange:
            stage = "exchange"
            extra["simulatedCases"] = validate_exchange(receipt((
                sys.executable, "-I", "-S", "-B", EXCHANGE)))
    except (OSError, ValueError) as error:
        reason = str(error) if isinstance(error, ValueError) else "producer unavailable"
        sys.exit(f"{stage} failed ({reason})")
    return {"suites": results, "dataCases": sum(results.values()), **extra}


def read_plan():
    """The capacity profile belongs to Node.js 24. The two groups also run with 26, and then without its plan."""
    version = subprocess.run(("node", "--version"), cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             check=True).stdout.decode("ascii").strip().removeprefix("v")
    major = version.split(".")[0]
    if major not in ("24", "26"):
        sys.exit(f"This needs Node.js 24 or 26, and here is {version}")
    if major == "26":
        return {"node": version, "result": "NEEDS_NODE_24"}
    plan = receipt(("sh", "scripts/test-current.sh", "--plan"))
    validate_plan(plan)
    return plan


def main():
    args = sys.argv[1:]
    if args not in ([], ["--list-suites"], ["--javascript-only"], ["--recovery-contracts"], ["--integration"],
                    ["--recovery-contracts", "--with-exchange"]) or sys.version_info < (3, 10):
        sys.exit("Usage for Python 3.10 or later: python3 -I -S -B scripts/test-linux-data.py "
                 "[--list-suites | --javascript-only | --recovery-contracts [--with-exchange] | --integration]")
    if args == ["--list-suites"]:
        return list_suites()
    integration = args == ["--integration"]
    stage = "source-tree"
    try:
        if integration:
            tree = selected_tree()
            stage = "source-observation"
            source = integration_source(os.environ["SOURCE_REVISION"])
            source["tree"] = tree
            if os.environ["VERIFY_PR_PARENTS"] == "true":
                source["parents"] = [os.environ["PR_BASE_REVISION"], os.environ["PR_HEAD_REVISION"]]
        stage = "capacity-plan"
        plan = read_plan()
        if integration:
            validate_plan(plan)
            scope = "OFFLINE_INTEGRATION"
            stage = "source-tree"
            require(selected_tree() == tree, "checkout changed before recovery")
            recovery = run_group(True, True)
            require(selected_tree() == tree, "checkout changed after recovery")
            linux = run_group(False, False)
            require(selected_tree() == tree, "checkout changed after Linux DATA")
            result = {"source": source, "recovery": recovery, "linux": linux}
        else:
            recovery_only = "--recovery-contracts" in args
            scope = "RECOVERY_CONTRACTS_DATA" if recovery_only else "LINUX_ACCEPTANCE_DATA"
            result = run_group(recovery_only, not args or "--with-exchange" in args)
    except (OSError, ValueError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        reason = str(error) if isinstance(error, ValueError) else "producer unavailable"
        sys.exit(f"{stage} failed ({reason})")
    print(json.dumps({"scope": scope, "platform": sys.platform,
                      "node": plan["node"], "python": sys.version.split()[0],
                      "capacityPlan": plan["result"], **result,
                      "nativeExecutions": 0, "productAcceptance": "NOT_ESTABLISHED"}))


if __name__ == "__main__":
    main()
