#!/usr/bin/env bash
set -euo pipefail

repository=resourcesatresource/node-api
api="repos/$repository"
tag=oci-production
commit=${1:-$(gh api "$api/commits/main" --jq .sha)}

if [[ ! $commit =~ ^[0-9a-f]{40}$ ]]; then
  echo "Use a full 40-character Git SHA from main." >&2
  exit 1
fi

comparison=$(gh api "$api/compare/$commit...main" --jq .status)
if [[ $comparison != identical && $comparison != ahead ]]; then
  echo "The requested commit must be on main." >&2
  exit 1
fi

message="OCI production release $commit requested at $(date -u +%FT%TZ)"
if [[ -n ${GITHUB_RUN_ID:-} ]]; then
  message="$message (run $GITHUB_RUN_ID, attempt $GITHUB_RUN_ATTEMPT)"
fi
request=$(gh api --method POST "$api/git/tags" --jq .sha \
  -f tag="$tag" -f message="$message" -f object="$commit" -f type=commit)
if gh api --silent "$api/git/ref/tags/$tag" 2>/dev/null; then
  gh api --silent --method PATCH "$api/git/refs/tags/$tag" -f sha="$request" -F force=true
else
  gh api --silent --method POST "$api/git/refs" -f ref="refs/tags/$tag" -f sha="$request"
fi

printf 'commit=%s\nrequest=%s\n' "$commit" "$request"
