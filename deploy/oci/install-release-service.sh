#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
nginx_host=/etc/nginx/conf.d/node-api-host-https.conf
status_include='    include /etc/nginx/node-api-release-status.conf;'

if ((EUID != 0)); then
  echo "Run the installer with sudo on the OCI host." >&2
  exit 1
fi

test -d /opt/node-api/current
test -x /usr/local/bin/node
test -x /usr/local/bin/npm
test -f "$nginx_host"
for command in git curl jq flock runuser nginx systemctl; do
  command -v "$command" >/dev/null
done
if ! id node-api-build >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin node-api-build
fi

install -d -m 0755 /usr/local/lib/node-api-deploy /var/lib/node-api-deploy
install -m 0755 "$script_dir/sync-release.sh" /usr/local/lib/node-api-deploy/
install -m 0644 "$script_dir/node-api-deploy.service" "$script_dir/node-api-deploy.timer" /etc/systemd/system/
install -m 0644 "$script_dir/nginx-release-status.conf" /etc/nginx/node-api-release-status.conf

if ! grep -Fxq "$status_include" "$nginx_host"; then
  grep -Eq '^    location / \{$' "$nginx_host"
  backup=$(mktemp)
  cp -p -- "$nginx_host" "$backup"
  sed -i '/^    location \/ {/i\    include /etc/nginx/node-api-release-status.conf;' "$nginx_host"
  if ! nginx -t; then
    cp -p -- "$backup" "$nginx_host"
    rm -f -- "$backup"
    exit 1
  fi
  rm -f -- "$backup"
else
  nginx -t
fi
systemctl reload nginx.service
systemctl daemon-reload
systemctl enable --now node-api-deploy.timer
systemctl list-timers node-api-deploy.timer
