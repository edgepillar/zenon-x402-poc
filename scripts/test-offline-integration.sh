#!/usr/bin/env bash
# Only the source and offline DATA selections are available.
set -euo pipefail
export GIT_NO_REPLACE_OBJECTS=1 GIT_OPTIONAL_LOCKS=0

usage() {
  printf '%s\n' 'Usage: bash scripts/test-offline-integration.sh {all|node-version|source-tree|recovery-contracts|linux-behavior}' >&2
  exit 2
}

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

verify_source_tree() {
  local revision parents worktree tree
  # A matching line alone does not establish a successful Git invocation.
  revision=$(git rev-parse HEAD) || return 1
  if [[ ! ${SOURCE_REVISION:-} =~ ^[0-9a-f]{40}$ || $revision != "$SOURCE_REVISION" ]]; then
    printf '%s\n' 'The checkout does not match the selected integration revision.' >&2
    return 1
  fi
  if [[ ${VERIFY_PR_PARENTS:?} == true ]]; then
    if [[ ! ${PR_BASE_REVISION:-} =~ ^[0-9a-f]{40}$ || ! ${PR_HEAD_REVISION:-} =~ ^[0-9a-f]{40}$ ]]; then
      printf '%s\n' 'Automatic PR integration requires both event revision IDs.' >&2
      return 1
    fi
    # Read raw headers because shallow Git history omits the merge parents.
    parents=$(git cat-file commit "$SOURCE_REVISION" | awk '/^$/ { body=1 } !body && /^parent / { print $2 }') || return 1
    if [[ $parents != "$PR_BASE_REVISION"$'\n'"$PR_HEAD_REVISION" ]]; then
      printf '%s\n' 'The integration revision does not merge the event base and head.' >&2
      return 1
    fi
  elif [[ $VERIFY_PR_PARENTS != false ]]; then
    printf '%s\n' 'The integration source verification mode must be true or false.' >&2
    return 1
  fi
  worktree=$(git status --porcelain=v1 --untracked-files=all --ignored=matching) || return 1
  if [[ -n $worktree ]]; then
    printf '%s\n' 'Integration checks require a clean checkout.' >&2
    return 1
  fi
  tree=$(git rev-parse "$SOURCE_REVISION^{tree}") || return 1
  [[ $tree =~ ^[0-9a-f]{40}$ ]] || return 1
  printf '%s\n' "$tree"
}

[[ $# == 1 ]] || usage
case $1 in
  node-version)
    node --version | cmp -s - <(printf 'v24.19.0\n') || exit 1
    exit 0 ;;
  source-tree) verify_source_tree || exit 1; exit 0 ;;
  all) exec python3 -I -S -B scripts/test-linux-data.py --integration ;;
  recovery-contracts|linux-behavior) ;;
  *) usage ;;
esac

# Publish a summary only after checking the same checkout again.
before=$(verify_source_tree)
if [[ $1 == recovery-contracts ]]; then
  result=$(python3 -I -S -B scripts/test-linux-data.py --recovery-contracts --with-exchange)
else
  result=$(python3 -I -S -B scripts/test-linux-data.py --javascript-only)
fi
after=$(verify_source_tree)
[[ $before == "$after" && -n $result ]] || exit 1
printf '%s\n' "$result"
