#!/usr/bin/env bash
# One hosted step per role. Check the installation selected before linking.
set -euo pipefail
[[ $# == 1 && ($1 == buyer || $1 == provider) ]] || exit 1
readonly role=$1
[[ ${RUNNER_ENVIRONMENT:?} == github-hosted && ${GITHUB_REF:?} == refs/heads/main ]] || exit 1
[[ ${GITHUB_EVENT_NAME:?} == workflow_dispatch && ${ADMISSION_NODE:?} == /*/node ]] || exit 1
[[ ${PINS:?} =~ ^[0-9a-f]{64}$ && ${NODE_DIGEST:?} =~ ^[0-9a-f]{64}$ ]] || exit 1
[[ -n ${EXPECTED_REPORT:?} && -n ${X402_PACKAGE_INPUTS:?} ]] || exit 1

verify_installation() {
  local report binary
  report=$(python3 -I -S -B qualification/compare-package-tree.py --source-pins-sha256 "$PINS" --fresh-install)
  if [[ "$report" != "$EXPECTED_REPORT" ]]; then
    printf 'Fresh installation changed %s %s admission\n' "$1" "$role" >&2
    exit 1
  fi
  binary=$(sha256sum -- "$ADMISSION_NODE")
  if [[ "${binary%% *}" != "$NODE_DIGEST" ]]; then
    printf 'Node changed %s %s admission\n' "$1" "$role" >&2
    exit 1
  fi
}

verify_installation before
# Check stdout and stderr separately. pipefail also requires the actual Node exit.
if ! {
  env -i PATH="$PATH" LANG=C WS_NO_BUFFER_UTIL=1 WS_NO_UTF_8_VALIDATE=1 \
    X402_PACKAGE_SMOKE=hosted X402_PACKAGE_INPUTS="$X402_PACKAGE_INPUTS" \
    "$ADMISSION_NODE" --no-addons --no-experimental-sqlite qualification/full-package-smoke.mjs "$role" \
    | cmp -s - <(printf 'FULL_PACKAGE_CHECK_PASS %s\n' "$role")
} 2>&1 | cmp -s - /dev/null; then
  printf 'Could not confirm %s admission\n' "$role" >&2
  exit 1
fi
verify_installation after
printf 'Verified %s admission READY\n' "$role"
