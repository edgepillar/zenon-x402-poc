"""Run the Linux acceptance DATA cases and the simulated exchange offline."""

import json
import os
import re
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
MAX_RECEIPT = 64 * 1024
NODE = ("node", "--no-addons", "--no-experimental-sqlite", "--permission",
        "--allow-fs-read=src", "--allow-fs-read=qualification")
SUITES = {
    "acceptance": (40, "G1_LINUX_CLI_ACCEPTANCE_PREFLIGHT_DATA"),
    "ledger": (33, "G1_LINUX_LEDGER_ACCEPTANCE_DATA"),
    "recorded-result": (48, "G1_G2_RECORDED_RESULT_INSPECTION_DATA"),
    "budget": (29, "G1_LINUX_SPENDING_ACCEPTANCE_DATA"),
    "signer": (37, "G2_LINUX_SAME_OWNER_SIGNER_HISTORY_DATA"),
    "provider": (37, "G1_LINUX_PROVIDER_LIFECYCLE_SELECTION_DATA"),
    "negative": (36, "G1_LINUX_SERVICE_NEGATIVE_DATA"),
    "offer-refusal": (25, "G1_LINUX_PUBLIC_OFFER_REFUSAL_DATA"),
}
ZERO = ("failed", "nativeExecutions", "SDK", "SQLite", "keys", "signatures",
        "sockets", "nonceSearches", "nodeChildren", "actualPrepare")
REQUIRED = {
    "provider": {"linux-provider-replays-the-original-buyer-block-at-the-first-confirmation-threshold"},
    "signer": {
        "linux-signer-both-ledger-probes-read-spent-history-under-a-declared-writer-reservation",
        "linux-signer-stopped-history-refuses-changed-context-or-grant-at-the-same-budget-revision",
        "linux-signer-spending-writer-rechecks-the-query-before-marking-a-reservation-spent",
        "linux-signer-active-owner-binds-each-write-before-the-budget-advances",
        "linux-signer-active-owner-allows-only-the-original-intent-to-complete-between-reads",
        "linux-signer-active-owner-rereads-both-tables-on-each-of-100-service-guards",
        "linux-signer-active-owner-holds-on-spent-history-drift-after-open-or-commit",
        "linux-signer-a-later-budget-cannot-reopen-a-spent-original-or-move-its-spend-day",
    },
    "recorded-result": {
        "recorded-inspection-rejects-a-rebuilt-intent-with-another-challenge-header",
        "recorded-inspection-rejects-a-rebuilt-intent-with-another-payment-header",
        "recorded-inspection-rejects-a-rebuilt-intent-with-another-custody-policy",
        "recorded-inspection-lost-response-requires-the-original-dispatch-revision",
        "recorded-inspection-lost-response-requires-consistent-dispatch-status",
        "recorded-inspection-coordinator-withholds-output-on-dispatch-mismatch",
        "recorded-inspection-refuses-a-consistent-receipt-for-different-payment",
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


def validate_exchange(result):
    require(set(result) == {"scope", "cases", "passed", "nativeExecutions"}
            and result["scope"] == "SIMULATED_TRANSCRIPT" and result["passed"] is True
            and type(result["cases"]) is int and result["cases"] >= 87
            and type(result["nativeExecutions"]) is int and result["nativeExecutions"] == 0,
            "incomplete simulated exchange")
    return result["cases"]


def main():
    if len(sys.argv) != 1 or sys.version_info < (3, 10):
        sys.exit("Use Python 3.10 or later with -I -S -B and no script arguments.")
    stage = "capacity-plan"
    try:
        plan = receipt(("sh", "scripts/test-current.sh", "--plan"))
        validate_plan(plan)
        results = {}
        for stage in SUITES:
            path = ("qualification/api-credit-recorded-result-inspection.behavior.mjs"
                    if stage == "recorded-result" else f"qualification/api-credit-linux-{stage}.behavior.mjs")
            results[stage] = validate_data(stage, receipt((*NODE, path)))
        stage = "exchange"
        exchange = validate_exchange(receipt((sys.executable, "-I", "-S", "-B",
                                              "qualification/api-credit-linux-acceptance-exchange.behavior.py")))
    except (OSError, ValueError) as error:
        reason = str(error) if isinstance(error, ValueError) else "producer unavailable"
        sys.exit(f"{stage} failed ({reason})")
    print(json.dumps({"scope": "LINUX_ACCEPTANCE_DATA", "platform": sys.platform,
                      "node": plan["node"], "python": sys.version.split()[0],
                      "capacityPlan": plan["result"], "suites": results, "dataCases": sum(results.values()),
                      "simulatedCases": exchange, "nativeExecutions": 0, "productAcceptance": "NOT_ESTABLISHED"}))


if __name__ == "__main__":
    main()
