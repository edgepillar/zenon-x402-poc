#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: bash scripts/test-native-integration.sh {source-tree|test [NODE_OPTIONS] FILE...|sqlite-store|durable|contention-smoke|contention|recovery-contracts|linux-behavior|demos}' >&2
  exit 2
}

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

verify_source_tree() {
  local parents
  if [[ $(git rev-parse HEAD) != "${SOURCE_REVISION:?}" ]]; then
    printf '%s\n' 'The checkout does not match the selected integration revision.' >&2
    return 1
  fi
  if [[ ${VERIFY_PR_PARENTS:?} == true ]]; then
    if [[ ! ${PR_BASE_REVISION:-} =~ ^[0-9a-f]{40}$ || ! ${PR_HEAD_REVISION:-} =~ ^[0-9a-f]{40}$ ]]; then
      printf '%s\n' 'Automatic PR integration requires both event revision IDs.' >&2
      return 1
    fi
    # Read raw headers because shallow Git history omits the merge parents.
    parents=$(git cat-file commit "$SOURCE_REVISION" | awk '/^$/ { body=1 } !body && /^parent / { print $2 }')
    if [[ $parents != "$PR_BASE_REVISION"$'\n'"$PR_HEAD_REVISION" ]]; then
      printf '%s\n' 'The integration revision does not merge the event base and head.' >&2
      return 1
    fi
  elif [[ $VERIFY_PR_PARENTS != false ]]; then
    printf '%s\n' 'The integration source verification mode must be true or false.' >&2
    return 1
  fi
  git rev-parse 'HEAD^{tree}'
}

run_required_demo() {
  local entry=$1
  local command=(npm --silent --ignore-scripts run "$entry")
  if "${command[@]}" | python3 -B -c '
import json
import sys

entry = sys.argv[1]
limit = 16 * 1024
raw = sys.stdin.buffer.read(limit + 1)
markers = {
    "demo:service-credit-loopback": b"SERVICE_CREDIT_LOOPBACK_DEMO_SUCCESS\n",
    "demo:service-credit-durable-loopback": b"SERVICE_CREDIT_DURABLE_LOOPBACK_DEMO_SUCCESS\n",
    "pilot:service-credit-durable-local-load": b"SERVICE_CREDIT_DURABLE_LOCAL_LOAD_PILOT_SUCCESS\n",
}
if len(raw) > limit or not raw.endswith(b"\n"):
    sys.exit(1)
if entry in markers:
    valid = raw == markers[entry]
elif entry == "demo":
    lines = raw.splitlines()
    valid = (lines[0] == b"HTTP: 200" and b"paid resource unlocked" in raw
             and all(sum(line.startswith(prefix) for line in lines) == 1
                     for prefix in (b"Payment requirements: ", b"Settlement: ", b"Resource: ")))
elif entry == "demo:service-credit":
    lines = raw.splitlines()
    valid = (len(lines) == 14 and lines[0] == b"SERVICE_CREDIT_MOCK_DEMO_SUCCESS"
             and lines[-1] == b"BENCHMARK=NO" and b"UNIQUE_SERVICE_REQUESTS=3" in lines
             and b"EXACT_REPLAYS=1" in lines and b"ADDITIONAL_MOCK_SETTLEMENTS=0" in lines)
else:
    try:
        result = json.loads(raw)
        valid = (entry == "benchmark:service-credit-local" and raw.count(b"\n") == 1
                 and type(result) is dict and type(result.get("benchmarkVersion")) is int
                 and result["benchmarkVersion"] == 1
                 and result.get("status") == "SERVICE_CREDIT_LOCAL_BENCHMARK_SUCCESS"
                 and result.get("warmupsPerLane") == 5 and result.get("measuredSamplesPerLane") == 30)
        for lane in ("listenerFree", "loopback"):
            median = result[lane]["medianMicroseconds"]
            p95 = result[lane]["p95Microseconds"]
            valid = valid and type(median) is int and type(p95) is int and 0 <= median <= p95
    except (KeyError, TypeError, ValueError):
        valid = False
sys.exit(0 if valid else 1)
' "$entry"; then
    printf 'Entry point passed: %s\n' "$entry"
  else
    printf 'Entry point failed or did not report its expected result: %s\n' "$entry" >&2
    return 1
  fi
}

cap_contention_report() {
  python3 -I -S -B -c '
import sys

limit = 64 * 1024
stream = sys.stdin.buffer
prefix = stream.read(limit + 1)
sys.stdout.buffer.write(prefix[:limit])
if len(prefix) > limit:
    while stream.read(limit):
        pass
    sys.stderr.write("Contention TAP output exceeded 65536 bytes.\n")
    sys.exit(1)
'
}

run_required_tests() {
  local report_mode=$1 minimum_tests=$2 argument selected=false
  shift 2
  for argument in "$@"; do
    case $argument in
      test/*.test.js|test/*.test.mjs) selected=true ;;
    esac
  done
  "$selected" || usage

  local command=(node --test --test-concurrency=1 --test-reporter=tap "$@")
  # Bound the contention stream before awk can buffer an oversized TAP line.
  if [[ $report_mode == bounded ]]; then
    "${command[@]}" | cap_contention_report
  else
    "${command[@]}"
  fi | TEST_ARGUMENTS="$(printf '%s\n' "$@")" TEST_ROOT="$PWD/" awk -v minimum_tests="$minimum_tests" '
    BEGIN {
      size = split(ENVIRON["TEST_ARGUMENTS"], arguments, "\n")
      for (i = 1; i <= size; i++) {
        path = arguments[i]
        if (path ~ /^test\//) {
          files[path] = files["./" path] = files[ENVIRON["TEST_ROOT"] path] = path
        }
      }
    }
    { print }
    /^TAP version 13$/ { headers++ }
    # Node reports a passing file as a single test when it registered none.
    /^ok [0-9]+ - / {
      top_level_passes++
      name = $0
      sub(/^ok [0-9]+ - /, "", name)
      if (name in files) {
        print "No integration tests ran in " files[name] "." > "/dev/stderr"
        empty_file = 1
      }
    }
    /^1\.\.[0-9]+$/ {
      plans++
      planned = substr($0, 4) + 0
    }
    /^# (tests|pass|fail|cancelled|skipped|todo) [0-9]+$/ {
      count[$2]++
      summary[$2] = $3 + 0
    }
    END {
      split("tests pass fail cancelled skipped todo", required, " ")
      complete = headers == 1
      for (field = 1; field <= 6; field++) {
        if (count[required[field]] != 1) complete = 0
      }
      if (!complete || empty_file || plans != 1 || top_level_passes != planned || planned == 0 ||
          summary["tests"] < minimum_tests || summary["pass"] != summary["tests"] ||
          summary["fail"] || summary["cancelled"] || summary["skipped"] || summary["todo"]) {
        printf "Required integration tests did not report a complete all-pass result (minimum %d tests).\n", minimum_tests > "/dev/stderr"
        exit 1
      }
    }
  '
}

run_durable_suite() {
  printf 'Durable integration suite %s\n' "$2"
  run_required_tests stream "$1" "$2"
}

run_required_durable() {
  # The TAP summary includes nested cases. Keep each file in its own report.
  run_durable_suite 71 test/service-credit-durable-execution-owner.test.js
  run_durable_suite 17 test/service-credit-durable-http-session.test.js
  run_durable_suite 18 test/service-credit-durable-http-integration.test.js
  run_durable_suite 48 test/service-credit-durable-loopback-demo.test.js
  run_durable_suite 24 test/service-credit-durable-local-load-pilot.test.js
  run_durable_suite 27 test/service-credit-local-benchmark.test.js
}

run_recovery_suite() {
  printf 'Recovery contract suite %s\n' "$2"
  run_required_tests stream "$1" --no-experimental-sqlite --test-isolation=none "$2"
}

run_required_recovery_contracts() {
  python3 -I -S -B -c '
import sys

if sys.version_info < (3, 10):
    sys.exit("The simulated transcript requires Python 3.10 or later.")
'
  # Isolate module hooks and require each suite to meet its own minimum.
  run_recovery_suite 3 test/sqlite-database-open-state.test.mjs
  run_recovery_suite 102 test/payer-v6-read-only-ownership.test.mjs
  run_recovery_suite 62 test/service-credit-sqlite-read-only-ownership.test.mjs
  run_recovery_suite 18 test/zenon-funding-intake-official-read.test.mjs
  run_recovery_suite 14 test/original-funding-spending-inspection-transaction.test.mjs
  run_recovery_suite 21 test/buyer-command-outcome.test.mjs
  run_recovery_suite 15 test/service-credit-execution-preparation-owner.test.mjs
  run_recovery_suite 71 test/funding-spv-commitment-expectations.test.js

  python3 -I -S -B qualification/api-credit-linux-acceptance-exchange.behavior.py |
    check_behavior_receipt exchange 74 SIMULATED_TRANSCRIPT
}

check_behavior_receipt() {
  # Summarize validated stdout only. pipefail also checks the producer exit.
  python3 -I -S -B -c '
import json
import sys

def invalid_constant(_):
    raise ValueError

def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result

suite, minimum, qualification = sys.argv[1:]
raw = sys.stdin.buffer.read(65537)
if len(raw) > 65536:
    sys.exit(f"{suite} exceeded the 64 KiB receipt limit.")
try:
    result = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object, parse_constant=invalid_constant)
except (ValueError, RecursionError):
    sys.exit(f"{suite} did not return one valid JSON receipt.")

if suite == "exchange":
    if (type(result) is not dict or set(result) != {"scope", "cases", "passed", "nativeExecutions"}
        or result["scope"] != qualification or result["passed"] is not True
        or type(result["cases"]) is not int or result["cases"] < int(minimum)
        or type(result["nativeExecutions"]) is not int or result["nativeExecutions"] != 0):
        sys.exit(f"The transcript suite requires at least {minimum} passing cases and zero native executions.")
    print(json.dumps(result))
    sys.exit(0)

zero = ["failed", "nativeExecutions", "SDK", "SQLite", "keys", "signatures", "sockets",
        "nonceSearches", "nodeChildren", "actualPrepare"]
if suite == "provider":
    zero.extend(["pythonHarnessExecutions", "installedSDKOrCoreEvaluation"])
if (type(result) is not dict or result.get("qualification") != qualification
    or any(type(result.get(k)) is not int or result[k] != 0 for k in zero)
    or type(result.get("passed")) is not int or result["passed"] < int(minimum)
    or type(result.get("cases")) is not list or len(result["cases"]) != result["passed"]):
    sys.exit(f"{suite} requires at least {minimum} passing DATA cases and zero native executions.")
seen = set()
for index, case in enumerate(result["cases"], 1):
    if (type(case) is not dict or set(case) != {"id", "status"} or case["status"] != "PASS"
        or type(case["id"]) is not str or not case["id"].strip() or case["id"] in seen):
        sys.exit(f"{suite} reported an invalid or duplicate result at case {index}.")
    seen.add(case["id"])
if suite == "signer" and not {
    "linux-signer-both-ledger-probes-read-spent-history-under-a-declared-writer-reservation",
    "linux-signer-stopped-history-refuses-changed-context-or-grant-at-the-same-budget-revision",
    "linux-signer-spending-writer-rechecks-the-query-before-marking-a-reservation-spent",
    "linux-signer-active-owner-binds-each-write-before-the-budget-advances",
    "linux-signer-active-owner-allows-only-the-original-intent-to-complete-between-reads",
    "linux-signer-active-owner-rereads-both-tables-on-each-of-100-service-guards",
    "linux-signer-active-owner-holds-on-spent-history-drift-after-open-or-commit",
    "linux-signer-a-later-budget-cannot-reopen-a-spent-original-or-move-its-spend-day",
}.issubset(seen):
    sys.exit("The signer suite is missing a required spending history case.")
if suite == "recorded-result" and not {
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
}.issubset(seen):
    sys.exit("The recorded result suite is missing a required funding or replay case.")
print(f"{suite} passed {len(seen)} DATA cases.")
' "$@"
}

run_linux_behavior_suite() {
  local suite=$1
  local entry="qualification/api-credit-linux-$suite.behavior.mjs"
  if [[ $suite == recorded-result ]]; then
    entry=qualification/api-credit-recorded-result-inspection.behavior.mjs
  fi
  printf 'Linux behavior suite %s\n' "$suite"
  node --no-experimental-sqlite --permission --allow-fs-read="$PWD/src" --allow-fs-read="$PWD/qualification" \
    "$entry" | check_behavior_receipt "$@"
}

run_required_linux_behavior() {
  # The application catalogs and the main capacity job pin different inputs.
  # Check the separate capacity manifest here without running its test suite.
  sh scripts/test-current.sh --plan | python3 -I -S -B -c '
import json
import sys

raw = sys.stdin.buffer.read(65537)
if len(raw) > 65536:
    sys.exit("Capacity plan exceeded the receipt limit.")
plan = json.loads(raw.decode("utf-8"))
if (plan["result"] != "PLAN_ONLY_NOT_EXECUTED"
        or plan["profileId"] != "p0-current-p2-capacity-node24-v3"
        or plan["executionRuntime"] != "24.19.0"
        or plan["sourceFiles"] != 22 or plan["selectedCases"] != 108
        or plan["installedDependencies"] is not False):
    sys.exit("Expected the current V3 capacity plan.")
print("V3 capacity plan matched 22 sources. The 108 selected tests were not run.")
'
  run_linux_behavior_suite acceptance 40 G1_LINUX_CLI_ACCEPTANCE_PREFLIGHT_DATA
  run_linux_behavior_suite ledger 32 G1_LINUX_LEDGER_ACCEPTANCE_DATA
  run_linux_behavior_suite recorded-result 48 G1_G2_RECORDED_RESULT_INSPECTION_DATA
  run_linux_behavior_suite budget 29 G1_LINUX_SPENDING_ACCEPTANCE_DATA
  run_linux_behavior_suite signer 37 G2_LINUX_SAME_OWNER_SIGNER_HISTORY_DATA
  run_linux_behavior_suite provider 37 G1_LINUX_PROVIDER_LIFECYCLE_SELECTION_DATA
  run_linux_behavior_suite negative 36 G1_LINUX_SERVICE_NEGATIVE_DATA
  run_linux_behavior_suite offer-refusal 21 G1_LINUX_PUBLIC_OFFER_REFUSAL_DATA
}

run_required_contention() {
  local race='real-process SQLite contention admits exactly one fresh callback fence winner'
  # Node matches descendants when their parent name matches. Exclude any child
  # outside the two selected cases before it runs.
  local other_cases="^${race} (?!same original\$|distinct originals\$)"
  local rounds=$1 round report passed=0
  for ((round = 1; round <= rounds; round++)); do
    if ! report="$(run_required_tests bounded 3 --test-name-pattern="^${race}$" \
      --test-skip-pattern="$other_cases" \
      test/service-credit-durable-execution-owner.test.js 2>&1 | cap_contention_report)" \
      || [[ $(grep -Fxc "ok 1 - ${race}" <<< "$report") != 1 ]] \
      || [[ $(grep -Ec '^[[:space:]]+ok 1 - same original$' <<< "$report") != 1 ]] \
      || [[ $(grep -Ec '^[[:space:]]+ok 2 - distinct originals$' <<< "$report") != 1 ]] \
      || ! grep -Fxq '# tests 3' <<< "$report"; then
      printf 'Contention round %s/%s failed or did not run\n%s\n' "$round" "$rounds" "$report" >&2
      break
    fi
    passed=$((passed + 1))
    printf 'Contention round %s/%s passed\n' "$round" "$rounds"
  done
  printf 'Contention rounds passed: %s/%s\n' "$passed" "$rounds"
  if [[ -n ${GITHUB_OUTPUT:-} ]]; then
    printf 'rounds_passed=%s\n' "$passed" >> "$GITHUB_OUTPUT"
  fi
  [[ $passed == "$rounds" ]]
}

case ${1:-} in
  source-tree)
    [[ $# == 1 ]] || usage
    verify_source_tree
    ;;
  test)
    shift
    (( $# > 0 )) || usage
    run_required_tests stream 1 "$@"
    ;;
  sqlite-store)
    [[ $# == 1 ]] || usage
    run_required_tests stream 150 test/service-credit-sqlite-store.test.js
    ;;
  durable)
    [[ $# == 1 ]] || usage
    run_required_durable
    ;;
  contention)
    [[ $# == 1 ]] || usage
    run_required_contention 50
    ;;
  contention-smoke)
    [[ $# == 1 ]] || usage
    run_required_contention 1
    ;;
  recovery-contracts)
    [[ $# == 1 ]] || usage
    run_required_recovery_contracts
    ;;
  linux-behavior)
    [[ $# == 1 ]] || usage
    run_required_linux_behavior
    ;;
  demos)
    entries=(demo:service-credit-durable-loopback pilot:service-credit-durable-local-load)
    if [[ $# == 1 ]]; then
      entries=(demo demo:service-credit demo:service-credit-loopback "${entries[@]}" benchmark:service-credit-local)
    elif [[ $# != 2 || $2 != --durable-only ]]; then
      printf '%s\n' 'Usage: bash scripts/test-native-integration.sh demos [--durable-only]' >&2
      exit 2
    fi
    status=0
    for entry in "${entries[@]}"; do
      if ! run_required_demo "$entry"; then status=1; fi
    done
    exit "$status"
    ;;
  *) usage ;;
esac
