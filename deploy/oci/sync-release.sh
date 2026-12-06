#!/usr/bin/env bash
set -euo pipefail

deploy_root=${NODE_API_DEPLOY_ROOT:-/opt/node-api}
state_dir=${NODE_API_DEPLOY_STATE:-/var/lib/node-api-deploy}
repository=${NODE_API_DEPLOY_REPOSITORY:-https://github.com/resourcesatresource/node-api.git}
releases="$deploy_root/releases"
current="$deploy_root/current"
status="$state_dir/status.json"
git_cache="$state_dir/source.git"
build_user=node-api-build
release_tag=refs/tags/oci-production
export GIT_TERMINAL_PROMPT=0

install -d -m 0755 "$releases" "$state_dir"
exec 9>"$state_dir/deploy.lock"
flock -n 9 || exit 0

publish_status() {
  local state=$1 active=$2 temporary
  temporary=$(mktemp "$state_dir/status.XXXXXX")
  jq -n --arg request "$request" --arg commit "$commit" --arg active "$active" \
    --arg state "$state" '{request: $request, commit: $commit, active: $active, state: $state}' > "$temporary"
  chmod 0644 "$temporary"
  mv -f -- "$temporary" "$status"
}

switch_to() {
  local temporary
  temporary=$(mktemp -d "$deploy_root/.release-link.XXXXXX")
  ln -s "$1" "$temporary/current" && mv -Tf -- "$temporary/current" "$current" && rmdir "$temporary"
}

wait_for_api() {
  local attempt
  for ((attempt = 0; attempt < 30; attempt++)); do
    if systemctl is-active --quiet node-api.service &&
      curl -fsS --max-time 3 http://127.0.0.1:3000/health-check 2>/dev/null |
        jq -e '.status == "OK"' >/dev/null &&
      curl -fsS --max-time 5 http://127.0.0.1:3000/api/genres 2>/dev/null |
        jq -e 'type == "array"' >/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if [[ -f "$status" ]] && jq -e '.state == "deploying"' "$status" >/dev/null; then
  previous_id=$(jq -er '.active' "$status")
  [[ $previous_id =~ ^[0-9a-f]{7,40}$ && -d "$releases/$previous_id" ]]
  if [[ $(readlink -f "$current") != "$releases/$previous_id" ]]; then
    echo "Restoring $previous_id after an interrupted deployment."
    switch_to "$releases/$previous_id"
    systemctl restart node-api.service
    wait_for_api
  fi
fi

remote_ref=$(git ls-remote --refs "$repository" "$release_tag")
[[ -n $remote_ref ]] || exit 0
read -r request _ <<< "$remote_ref"
[[ $request =~ ^[0-9a-f]{40}$ ]]
if [[ -f "$status" ]] && jq -e --arg request "$request" '
  .request == $request and (.state == "deployed" or .state == "failed" or .state == "rollback-failed")
' "$status" >/dev/null; then
  exit 0
fi

if [[ ! -d "$git_cache" ]]; then
  git init --bare --quiet "$git_cache"
fi
git --git-dir="$git_cache" fetch --quiet --no-tags "$repository" \
  +refs/heads/main:refs/deploy/main "+$release_tag:refs/deploy/request"
request=$(git --git-dir="$git_cache" rev-parse refs/deploy/request)
commit=$(git --git-dir="$git_cache" rev-parse 'refs/deploy/request^{commit}')
previous=$(readlink -f "$current")
previous_id=${previous##*/}
[[ $previous_id =~ ^[0-9a-f]{7,40}$ && $previous == "$releases/$previous_id" && -d $previous ]]
if ! git --git-dir="$git_cache" merge-base --is-ancestor "$commit" refs/deploy/main; then
  publish_status failed "$previous_id"
  echo "Requested commit $commit is outside main." >&2
  exit 1
fi

next_release="$releases/$commit"
staging=
switch_pending=false
finish() {
  local result=$? state=failed active=$previous_id
  trap - EXIT
  if ((result != 0)); then
    if $switch_pending; then
      if switch_to "$previous" && systemctl restart node-api.service && wait_for_api; then
        echo "Restored API release $previous_id." >&2
      else
        state=rollback-failed
        active=
        echo "Rollback health check failed." >&2
      fi
    fi
    publish_status "$state" "$active"
  fi
  if [[ -n $staging ]]; then
    rm -rf -- "$staging"
  fi
  exit "$result"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
publish_status deploying "$previous_id"

if [[ $previous == "$next_release" ]]; then
  wait_for_api
else
  if [[ ! -d "$next_release" ]]; then
    staging=$(mktemp -d "$releases/.stage.XXXXXX")
    git --git-dir="$git_cache" archive "$commit" | tar --no-same-owner -xf - -C "$staging"
    chown -hR "$build_user:$build_user" "$staging"
    install -d -o "$build_user" -g "$build_user" "$state_dir/npm"
    (
      cd "$staging"
      runuser -u "$build_user" -- env PATH=/usr/local/bin:/usr/bin:/bin \
        /usr/local/bin/npm ci --omit=dev --no-audit --no-fund --cache "$state_dir/npm"
      shopt -s nullglob
      tests=(tests/*.test.js)
      if ((${#tests[@]})); then
        runuser -u "$build_user" -- /usr/local/bin/node --test "${tests[@]}"
      fi
    )
    chown -hR root:root "$staging"
    chmod 0755 "$staging"
    mv -T -- "$staging" "$next_release"
    staging=
  fi
  [[ -f "$next_release/index.js" && -d "$next_release/node_modules" ]]
  switch_pending=true
  switch_to "$next_release"
  systemctl restart node-api.service
  wait_for_api
fi

publish_status deployed "$commit"
echo "Active API release $commit."
