#!/usr/bin/env bash
# Exercise the actual shell pipelines using only builtins and cmp.
set -euo pipefail
readonly script=qualification/check-fresh-admission.sh
compare=$(command -v cmp)
readonly compare
[[ $compare == /* && -f $script ]]
PATH=/no-external-commands
RUNNER_ENVIRONMENT=github-hosted GITHUB_REF=refs/heads/main GITHUB_EVENT_NAME=workflow_dispatch
ADMISSION_NODE='/selected runtime/bin/node'
PINS=$(printf '%064d' 1)
NODE_DIGEST=$(printf '%064d' 2)
EXPECTED_REPORT=original X402_PACKAGE_INPUTS='{"scope":"admission"}'

cmp() { "$compare" "$@"; }

python3() {
  [[ $* == "-I -S -B qualification/compare-package-tree.py --source-pins-sha256 $PINS --fresh-install" ]] || return 2
  printf 'tree ' >&3
  read -r tree
  printf '%s\n' "$tree"
  [[ $fault != tree-exit ]]
}

sha256sum() {
  [[ $# == 2 && $1 == -- && $2 == "$ADMISSION_NODE" ]] || return 2
  printf 'node ' >&3
  read -r digest
  printf '%s  %s\n' "$digest" "$2"
  [[ $fault != digest-exit ]]
}

env() {
  printf 'probe ' >&3
  [[ $# == 12 && $1 == -i && $2 == "PATH=$PATH" && $3 == LANG=C &&
     $4 == WS_NO_BUFFER_UTIL=1 && $5 == WS_NO_UTF_8_VALIDATE=1 &&
     $6 == X402_PACKAGE_SMOKE=hosted && $7 == "X402_PACKAGE_INPUTS=$X402_PACKAGE_INPUTS" &&
     $8 == "$ADMISSION_NODE" && $9 == --no-addons && ${10} == --no-experimental-sqlite &&
     ${11} == qualification/full-package-smoke.mjs && ${12} == "$requested" ]] || return 2
  case $fault in
    missing) return 0 ;;
    other) printf 'FULL_PACKAGE_CHECK_PASS other\n'; return 0 ;;
    diagnostic) printf 'private detail\n' >&2 ;;
  esac
  printf 'FULL_PACKAGE_CHECK_PASS %s\n' "$requested"
  if [[ $fault == extra ]]; then printf '\n'; fi
  [[ $fault != probe-exit ]]
}

check_case() {
  local requested=$1 fault=$2 trace=$3 first=original last=original before=$NODE_DIGEST after=$NODE_DIGEST
  local output status
  case $fault in
    before-tree) first=other ;;
    after-tree) last=other ;;
    before-node) before=other ;;
    after-node) after=other ;;
  esac
  # Read the two pairs in order across the command substitutions. FD 3
  # records calls independently of the probe's two captured streams.
  set +e
  output=$(printf '%s\n' "$first" "$before" "$last" "$after" |
    (exec 3>&1; source "$script" "$requested") 2>&1)
  status=$?
  set -e
  if [[ $fault == success ]]; then
    [[ $status == 0 && "$output" == "${trace}Verified $requested admission READY" ]] && return 0
  elif [[ $status != 0 && "$output" == "$trace"* && "$output" != *READY* && "$output" != *'private detail'* ]]; then
    [[ $trace == *probe* || "$output" != *probe* ]] && return 0
  fi
  printf 'Unexpected result for %s %s\n' "$requested" "$fault" >&2
  exit 1
}

for selected in buyer provider; do
  check_case "$selected" success 'tree node probe tree node '
  for problem in before-tree tree-exit; do check_case "$selected" "$problem" 'tree '; done
  for problem in before-node digest-exit; do check_case "$selected" "$problem" 'tree node '; done
  for problem in missing other diagnostic extra probe-exit; do check_case "$selected" "$problem" 'tree node probe '; done
  check_case "$selected" after-tree 'tree node probe tree '
  check_case "$selected" after-node 'tree node probe tree node '
done
check_case exports invalid ''
GITHUB_EVENT_NAME=push check_case buyer invalid ''
RUNNER_ENVIRONMENT=self-hosted check_case provider invalid ''
GITHUB_REF=refs/heads/other check_case provider invalid ''
printf 'Fresh admission shell checks passed\n'
