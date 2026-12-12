#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: bash scripts/test-native-integration.sh {source-tree|test [NODE_OPTIONS] FILE...|sqlite-store|contention-smoke|contention|recovery-contracts|demos}' >&2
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

run_required_recovery_contracts() {
  local suite transcript
  python3 -I -S -B -c '
import sys

if sys.version_info < (3, 10):
    sys.exit("The simulated transcript requires Python 3.10 or later.")
'
  # Each suite gets its own process for its module hooks and mocked ports.
  run_required_tests stream 3 --no-experimental-sqlite --test-isolation=none \
    test/sqlite-database-open-state.test.mjs
  for suite in \
    test/payer-v6-read-only-ownership.test.mjs \
    test/service-credit-sqlite-read-only-ownership.test.mjs \
    test/zenon-funding-intake-official-read.test.mjs \
    test/original-funding-spending-inspection-transaction.test.mjs \
    test/service-credit-execution-preparation-owner.test.mjs \
    test/funding-spv-commitment-expectations.test.js; do
    printf 'Recovery contract suite %s\n' "$suite"
    run_required_tests stream 1 --no-experimental-sqlite --test-isolation=none "$suite"
  done

  transcript=$(python3 -I -S -B qualification/api-credit-linux-acceptance-exchange.behavior.py)
  python3 -I -S -B -c '
import json
import sys

receipt = json.load(sys.stdin)
if (type(receipt) is not dict or set(receipt) != {"scope", "cases", "passed", "nativeExecutions"}
    or receipt["scope"] != "SIMULATED_TRANSCRIPT" or receipt["passed"] is not True
    or type(receipt["cases"]) is not int or receipt["cases"] <= 0
    or type(receipt["nativeExecutions"]) is not int or receipt["nativeExecutions"] != 0):
    sys.exit("The transcript suite did not report a complete passing receipt.")
print(json.dumps(receipt))
' <<< "$transcript"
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
  demos)
    [[ $# == 1 ]] || usage
    status=0
    for entry in demo demo:service-credit demo:service-credit-loopback \
      demo:service-credit-durable-loopback pilot:service-credit-durable-local-load \
      benchmark:service-credit-local; do
      if ! run_required_demo "$entry"; then status=1; fi
    done
    exit "$status"
    ;;
  *) usage ;;
esac
