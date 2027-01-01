# Deployment runbook

## Service map

| Service | Source | Production | How it deploys |
| --- | --- | --- | --- |
| Node API and API reference | [node-api](https://github.com/resourcesatresource/node-api) | [Oracle Cloud API](https://137-23-58-36.sslip.io/) | Run **Deploy API to OCI** in GitHub Actions |
| Movies Genres | [genre](https://github.com/resourcesatresource/genre) | [Movies Genres on Netlify](https://movies-genres.netlify.app/) | Build and publish the approved frontend revision on Netlify |
| ConnectWM | [connectwm](https://github.com/resourcesatresource/connectwm) | [ConnectWM on Netlify](https://connectwm.netlify.app/) | Build and publish on Netlify, with a GitHub Actions build hook available |
| API fallback | [node-api](https://github.com/resourcesatresource/node-api) | [Render API health](https://node-api-3m9u.onrender.com/health-check) | Deploy a specific commit from the Render dashboard |
| Production database | MongoDB Atlas | Shared by OCI and Render | Preserve the existing database and apply migrations during a release |
| Password reset email | Nodemailer in `node-api` | Gmail SMTP | Configure the sender credentials on the API host and verify delivery |

The customer deduplication release used commit [`b052919`](https://github.com/resourcesatresource/node-api/commit/b05291949c8411d7414d64446d54af4c5bd1e5bc). To identify the release currently running on OCI, read `/opt/node-api/current`. For a coordinated release, record the API and frontend commits and the prior Netlify deploys. Deploy and verify the API before publishing a frontend that depends on it. A frontend-only release starts with its Netlify build.

## Deploy the Node API to the existing OCI VM

After [the one-time setup](#set-up-github-deployments-on-oci), a normal API release takes three steps.

1. Merge the API PR into `main`.
2. Open [Deploy API to OCI](https://github.com/resourcesatresource/node-api/actions/workflows/deploy-oci.yml), choose **Run workflow**, select `main`, and leave **commit** blank.
3. Wait for the workflow summary to show the active SHA. The VM checks for the request about once a minute, installs and tests the release before switching, and keeps the previous release if the new one fails. Verify a relevant API response over HTTPS.

The workflow publishes a request using the `oci-production` tag. The VM fetches it over outbound HTTPS, so routine releases work when your public IP changes. The API credentials and SSH key stay on their current hosts. Merging a PR leaves it ready for a separate release decision. Netlify still deploys the frontends, and Render uses its existing version-tag workflow. [Run a GitHub workflow manually](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

To roll back, run the same workflow with the full SHA of the previous working, database-compatible commit from `main`. A rerun creates a fresh request after a failed build. If a release needs a database migration, coordinate it using [MongoDB and migrations](#mongodb-and-migrations) before requesting the application release.

### Set up GitHub deployments on OCI

Install the release service once, or repeat after rebuilding the host or updating the deployment tooling. Start with a healthy API and working SSH access. This setup installs an unprivileged build user, a systemd timer, and a read-only Nginx status endpoint. The main branch must contain the workflow for the **Run workflow** button to appear.

From a local checkout of `node-api`, use the SSH key for the existing OCI VM.

```sh
git fetch origin
ssh_key='<path to your OCI SSH key>'
git archive origin/main deploy/oci |
  ssh -i "$ssh_key" -o IdentitiesOnly=yes ubuntu@137.23.58.36 '
    set -eu
    setup_dir=$(mktemp -d)
    trap '\''rm -rf -- "$setup_dir"'\'' EXIT
    tar -xf - -C "$setup_dir"
    sudo bash "$setup_dir/deploy/oci/install-release-service.sh"
  '
```

The installer enables the timer. If the repository already has an `oci-production` request, the VM will pick it up on the next check. After the first release, use the [live release status](https://137-23-58-36.sslip.io/.well-known/node-api-release) or the following commands to find the active commit and investigate failures.

```sh
systemctl list-timers node-api-deploy.timer
sudo journalctl -u node-api-deploy.service -n 80 --no-pager
readlink -f /opt/node-api/current
```

Before a manual rollback, run `sudo systemctl disable --now node-api-deploy.timer` and confirm `node-api-deploy.service` has finished. After resolving the issue, re-enable the timer with `sudo systemctl enable --now node-api-deploy.timer` and request the intended release. A rollback changes the application revision. Coordinate database recovery separately.

### Manual OCI release

Use the SSH workflow for first-time provisioning or when GitHub deployment is unavailable. The VM runs Ubuntu 24.04 on `VM.Standard.E2.1.Micro` in the Mumbai home region. Its reserved IPv4 is `137.23.58.36`. Nginx sends requests to Node on `127.0.0.1:3000`.

1. Fetch the approved ref in a checkout of `node-api`. Use the exact commit in your release notes. Set `ssh_key` to the private key matching the public key installed for `ubuntu`.

   ```sh
   git fetch origin
   release_ref='<approved commit or remote ref>'
   release_sha=$(git rev-parse --verify "${release_ref}^{commit}")
   ssh_key='<path to your OCI SSH key>'
   archive="node-api-$release_sha.tar.gz"

   git archive --format=tar.gz --output="$archive" "$release_sha"
   shasum -a 256 "$archive" > "$archive.sha256"
   scp -i "$ssh_key" -o IdentitiesOnly=yes "$archive" "$archive.sha256" ubuntu@137.23.58.36:/var/tmp/
   ssh -i "$ssh_key" -o IdentitiesOnly=yes ubuntu@137.23.58.36
   ```

2. On the VM, use the same SHA to stage a new release directory. Install the locked dependencies on the VM so native modules such as `bcrypt` match its architecture. The running service continues to use its current release while this runs.

   ```sh
   release_sha='<same commit SHA>'
   release_dir="/opt/node-api/releases/$release_sha"
   archive="/var/tmp/node-api-$release_sha.tar.gz"
   current=/opt/node-api/current
   previous_release=$(readlink -f "$current")

   (cd /var/tmp && sha256sum -c "node-api-$release_sha.tar.gz.sha256") &&
     sudo test ! -e "$release_dir" &&
     sudo install -d -o node-api -g node-api -m 0755 "$release_dir" &&
     sudo tar --no-same-owner -xzf "$archive" -C "$release_dir" &&
     sudo chown -R node-api:node-api "$release_dir" &&
     (
       cd "$release_dir" || exit
       npm_cache=$(sudo -u node-api mktemp -d /var/tmp/node-api-npm.XXXXXX) || exit
       trap 'sudo -u node-api rm -rf -- "$npm_cache"' EXIT
       sudo -u node-api env PATH=/usr/local/bin:/usr/bin:/bin \
         /usr/local/bin/npm ci --omit=dev --cache "$npm_cache" &&
       /usr/local/bin/node --test tests/*.test.js
     ) &&
     sudo chown -R root:root "$release_dir"
   ```

3. If the release needs a database migration, follow [MongoDB and migrations](#mongodb-and-migrations) before activating it. Once staging and any migration pass, switch the symlink and restart. Record `previous_release` so another operator can roll back.

   ```sh
   next_link="/opt/node-api/.current-$release_sha-$$"
   sudo ln -s "$release_dir" "$next_link" &&
     sudo mv -Tf "$next_link" "$current" &&
     sudo systemctl restart node-api

   sudo systemctl is-active node-api
   readlink -f "$current"
   sudo journalctl -u node-api -n 30 --no-pager
   ```

4. From outside the VM, check trusted HTTPS, the database-backed genre list, and the published API spec.

   ```sh
   api=https://137-23-58-36.sslip.io
   curl -fsS "$api/health-check" | jq -e '.status == "OK"'
   curl -fsS "$api/api/genres" | jq -e 'type == "array"'
   curl -fsS "$api/openapi.json" | jq -e '.openapi and .paths'
   ```

   For a profile image release, use a test account to upload an image and verify that the signed-in profile and public profile both render it. Clear the test image and confirm both responses return `null`.

### Roll back an OCI release

Choose the previous release directory that was healthy and is compatible with the current database. Switching the symlink restarts the app on that version. Database recovery is a separate operation.

```sh
previous_release='/opt/node-api/releases/<previous release directory>'
rollback_link="/opt/node-api/.rollback-$$"
sudo test -f "$previous_release/index.js" &&
  sudo ln -s "$previous_release" "$rollback_link" &&
  sudo mv -Tf "$rollback_link" /opt/node-api/current &&
  sudo systemctl restart node-api
```

Repeat the public checks after rollback. Investigate startup failures with `sudo journalctl -u node-api -n 80 --no-pager`. If HTTPS returns a `502`, check the service and `curl -fsS http://127.0.0.1:3000/health-check` on the VM.

## Rebuild or recover the OCI host

1. Confirm Always Free capacity and boot-volume quota in the OCI home region. Provision Ubuntu 24.04 with an Always Free shape, a public subnet with an internet route, and the retained reserved IPv4. Install the team's SSH public key. Allow TCP `80` and `443` publicly. Allow TCP `22` from the operator's current IPv4 as a `/32` in both OCI and Ubuntu. Keep TCP `3000` private. [OCI Always Free limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [Reserved public IPv4 addresses](https://docs.oracle.com/en-us/iaas/Content/Network/Tasks/managingpublicIPs.htm)
2. Install Node.js 22 for the VM's architecture so `node` and `npm` are available under `/usr/local/bin`. Install Nginx, Certbot, `curl`, and `jq`. Create the `node-api` system user and group and the directory `/opt/node-api/releases`. Stage the chosen release using the SSH procedure. On an empty host, there is no prior symlink to record. [Node.js releases](https://nodejs.org/en/about/previous-releases)
3. Restore the API environment from the team's secret store to `/etc/node-api.env` with owner `root:root` and mode `0600`. Check the database allowlist and complete any required migration before first start. With `release_dir` set to the staged release, install [the repository unit](deploy/oci/node-api.service) and start the app.

   ```sh
   sudo install -m 0644 "$release_dir/deploy/oci/node-api.service" /etc/systemd/system/node-api.service
   sudo ln -s "$release_dir" /opt/node-api/current
   sudo systemctl daemon-reload
   sudo systemctl enable --now node-api
   curl -fsS http://127.0.0.1:3000/health-check
   ```

| API setting | OCI value or source |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST`, `PORT` | `127.0.0.1`, `3000` |
| `PRODUCTION_DB_URL` | Existing production MongoDB connection string from the secret store |
| `PRIVATE_JWT_KEY` | Existing production signing key, preserved to keep sessions valid |
| `PROJECT_SUPER_USER` | Existing project administrator email |
| `NODE_MAILER_EMAIL_USER`, `NODE_MAILER_EMAIL_PASS` | Existing Gmail sender and its app password |
| `FRONTEND_URL` | Optional reset-link origin. The default is `https://movies-genres.netlify.app` |

### HTTPS and certificate renewal

Install [the HTTP template](deploy/oci/nginx-http.conf.template) before requesting a certificate. Run this from the deployed release directory. Use Certbot 5.4 or newer for the optional IP certificate. [Let's Encrypt IP and short-lived certificates](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)

```sh
api_host=137-23-58-36.sslip.io
sudo install -d -m 0755 /var/www/letsencrypt/.well-known/acme-challenge
sed "s/__PUBLIC_HOST__/$api_host/g" deploy/oci/nginx-http.conf.template |
  sudo tee /etc/nginx/conf.d/node-api-host-http.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot --webroot-path /var/www/letsencrypt \
  --preferred-profile shortlived --cert-name "$api_host" -d "$api_host"
```

Install [the HTTPS template](deploy/oci/nginx-https.conf.template) in `/etc/nginx/conf.d/node-api-host-https.conf` with both `__PUBLIC_HOST__` and `__CERTIFICATE_NAME__` set to that hostname. The current VM also serves the raw IP with a separate certificate lineage. To restore it, render a separate HTTP virtual host with the raw IP as its server name and keep the same challenge webroot. Request an IP-only certificate with `--preferred-profile shortlived --cert-name 137.23.58.36 --ip-address 137.23.58.36` in webroot mode, then render a separate HTTPS virtual host using the IP lineage. Keep Netlify builds set to the hostname.

Install [the Nginx deploy hook](deploy/oci/reload-nginx) with mode `0755`. Check the renewal timer and verify the challenge and reload hook after rebuilding the host or changing TLS configuration.

```sh
sudo install -m 0755 deploy/oci/reload-nginx /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certificates
systemctl list-timers --all '*certbot*'
sudo certbot renew --dry-run --run-deploy-hooks
curl -fsSI http://137-23-58-36.sslip.io/health-check
```

The HTTP check should return a redirect to HTTPS. The ACME challenge path stays reachable over HTTP. The live host uses `snap.certbot.renew.timer`. Short-lived certificates require working automated renewal. [Certbot renewal guidance](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates)

### SSH access

The Ubuntu host uses the persistent `NODE_API_INGRESS` iptables chain. Inspect it with `sudo iptables -S NODE_API_INGRESS`. When the operator's public IP changes, update both the OCI ingress rule and the persisted host rule in `/etc/iptables/rules.v4`. Keep an existing SSH session open or use an already approved source until a new session succeeds. If SSH already times out, check both rules and use OCI console recovery if necessary. For offline recovery, work on a clone and preserve the original boot disk when replacing it. [OCI console recovery](https://docs.oracle.com/en-us/iaas/Content/Compute/References/serialconsole.htm) · [Boot volume replacement](https://docs.oracle.com/en-us/iaas/Content/Compute/Tasks/replacingbootvolume.htm)

## Deploy the Netlify frontends

| Site | Build command | Publish directory | Production build variable |
| --- | --- | --- | --- |
| Movies Genres | `npm run build` | `dist` | `VITE_REACT_APP_BASE_URL=https://137-23-58-36.sslip.io` |
| ConnectWM | `npm run build` | `build` | `REACT_APP_API_BASE_URL=https://137-23-58-36.sslip.io/api/` |

1. Open the existing Netlify project and confirm the linked repository and production branch before publishing. Make the approved commit available on that branch or use the site's existing release process. Match the build command and publish directory above. The Movies Genres repository pins Node `18.19.0`, which is also the version used by the current ConnectWM tag workflow. Check the last successful Netlify build settings before changing the build runtime.
2. Set the matching API variable for the **Production** deploy context. Both values are compiled into the browser bundle. Movies Genres adds `/api` in its endpoint paths, and ConnectWM expects it in the base URL. Keep API credentials and signing keys in the backend environment. [Netlify build variables](https://docs.netlify.com/build/environment-variables/overview/)
3. Trigger a production build in Netlify and wait for it to publish. For a Git-linked site with production builds enabled, a push to the configured production branch can trigger this build. A change to a build variable also needs a new build. Check the published deploy's source commit and retain the previous deploy for rollback. Both projects ship `public/_redirects` for direct navigation to SPA routes. [Netlify production deploys](https://docs.netlify.com/deploy/deploy-types/production-deploy/)
4. On Movies Genres, verify the genre list, login, and a direct load of the reset-password page. On ConnectWM, verify login and a direct load of a known public profile. In browser developer tools, confirm the requests use `137-23-58-36.sslip.io` and return the expected responses.

ConnectWM also has a [tag-triggered GitHub Actions workflow](https://github.com/resourcesatresource/connectwm/blob/master/.github/workflows/deploy-on-tag-commit.yml). A `v*` tag sends a request to `NETLIFY_BUILD_HOOK`. Netlify builds the branch configured on that hook, so check that the branch points to the intended revision. The workflow's `DISCORD_WEBHOOK_URL` sends a notification after the hook request succeeds. Check Netlify for the actual build and publish result. [Netlify build hooks](https://docs.netlify.com/build/configure-builds/build-hooks/)

For a manual release from a specific commit, build in a clean checkout of that commit. Run `npm ci`, set the site's production build variable from the table, then run `npm run build`. Upload the resulting publish directory to the existing Netlify project. Confirm the project name before publishing. [Manual Netlify deploys](https://docs.netlify.com/deploy/create-deploys/)

To roll back a frontend, open its Netlify Deploys page and publish the previous working deploy. This restores the previous bundle and its baked-in API URL. To change the API URL while keeping the current frontend revision, edit the Production build variable and trigger a fresh build. [Netlify rollbacks](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/#rollbacks)

## MongoDB and migrations

Reuse the production database for routine releases. In Atlas, allow the OCI server's reserved IPv4 `137.23.58.36/32`. Preserve Render's existing database access while it serves as the fallback. For a replacement host that uses a different IPv4, allow the new egress IP before testing the app against Atlas. [Atlas IP access lists](https://www.mongodb.com/docs/atlas/security/ip-access-list/)

Before a data migration, take a backup and verify that it can be restored to an isolated database. Use the Atlas backup method available to the cluster or MongoDB Database Tools. Keep a protected copy outside the VM. Coordinate the write window across OCI and Render, then run the migration using the approved release and its production environment. Verify the migration and application on the new release before resuming writes. [MongoDB backups with mongodump](https://www.mongodb.com/docs/database-tools/mongodump/)

The customer deduplication migration already ran in production. The API verifies the unique `customers.userId` index at startup. When deploying to a database that still has duplicates, review the dry run in [the customer repair instructions](README.md#repair-duplicate-customer-records), resolve conflicts while preserving source records in a backup, and verify that all affected accounts return one profile with their original connections. A filesystem or code rollback leaves the MongoDB migration in place.

## Password reset email

Restore the existing Gmail sender and app password on OCI or Render using the API environment settings. If credentials change, restart the systemd service on OCI or deploy the updated environment on Render. Use a test account to request a password reset from Movies Genres, check that the email arrives, open the HTTPS link under the configured frontend origin, and verify that the new password allows login. Keep the reset token out of logs and screenshots. [Google app passwords](https://support.google.com/accounts/answer/185833)

## Render fallback and frontend failover

Use the [Render dashboard](https://dashboard.render.com/) to select the existing Node API web service. For a fallback release, set Node.js 22, use `npm ci --omit=dev` as the build command and `npm start` as the start command, and configure `/health-check` as the health check. Use Render's assigned port and allow binding on `0.0.0.0`. Preserve the production database, signing key, and sender settings. Choose **Manual Deploy → Deploy a specific commit** and verify both `/health-check` and `/api/genres`. [Render deployments](https://render.com/docs/deploys) · [Render Node.js settings](https://render.com/docs/node-version)

The [legacy CircleCI workflow](.circleci/config.yml) posts `RENDER_DEPLOY_HOOK` for matching `v*` version tags after its install job. It uses a legacy Node 14 executor. Use the Render dashboard for an explicit Node 22 fallback release and record the deployed commit.

If OCI is unavailable and Render passes the checks for the client release, set Movies Genres to `https://node-api-3m9u.onrender.com` and ConnectWM to `https://node-api-3m9u.onrender.com/api/` using their production build variables. Rebuild both sites and test login and reads. Once OCI is healthy, restore the OCI variables and publish new builds to switch back.

## Email verification release

Use Node 22. Run `npm ci`, `node --test tests/*.test.js` and `npm run test:email`. The latter downloads a MongoDB binary on first use, runs a disposable replica set and mocks SMTP. Application databases must support transactions. Keep the same private JWT key on both hosts. Former-address lookup hashes depend on it.

1. Back up Atlas and rehearse a restore and the migration in isolation. Use the same environment as the release. `node scripts/migrate-email.js` reports changes without applying them. Resolve invalid addresses, duplicate normalized addresses, orphaned requests or a missing configured superuser by account ID. Do not merge records. Confirm the existing superuser ID before proceeding.
2. Pause writes on OCI and Render. With the release environment loaded, run `node scripts/migrate-email.js --apply` once. Use `NODE_ENV=production` only for the approved production window. Repeat the dry run and check zero changes, unique sparse email and formerKey indexes and matching account and customer counts. Do not resume on an index failure. The script preserves existing verification and leaves legacy accounts unverified.
3. Deploy the same API on both hosts. For a short mixed-client window only, `EMAIL_COMPAT=true` permits legacy registration and access, including email-based moderation for unchanged addresses. A retired address requires the new client and account ID. Reclamation stays disabled during this window. Password reset requires a verified address immediately. Use `EMAIL_RECLAIM=false` initially. Confirm mail delivery and trusted proxy IP configuration. Verify the OTP and rate limit collections have their TTL and unique indexes before enabling traffic.
4. Build and release both apps. Both default to resourcesatresource@gmail.com for recovery. To override, configure the same monitored support mailbox in `VITE_SUPPORT_EMAIL` (Movies Genres) and `REACT_APP_SUPPORT_EMAIL` (ConnectWM). Test a correction and sign-in across both apps. Remove EMAIL_COMPAT on both hosts to require OTP signup and block unverified sessions on protected routes. Check the old client cannot register without a code. Old reset links must be requested again.
5. Enable `EMAIL_RECLAIM=true` for both signup and signed-in email changes on both hosts after staging tests for concurrent claims, account isolation and previous-account recovery. Monitor mail failures, verification completion and login/recovery errors using status codes and endpoint paths only. Disable reclamation first on failure. Roll back only to ID-aware versions that preserve verification. Never restore an email-based login middleware after addresses have moved.

### Support invitations

For unverified users who have lost their password, open a private support case and record the independent evidence, reviewer and original account ID. A public profile or access to a disputed address alone cannot establish ownership. If evidence is insufficient, decline and suggest a new account. Never ask for passwords or OTPs.

After approval, an authorized operator with access to the API environment runs `node scripts/invite-recovery.js USER_ID APPROVED_ADDRESS CASE_ID`. This sends an invitation to the approved address and replaces any earlier invitation. The user has one hour to open the recovery options (sign-in in Movies Genres or Forgot Password in ConnectWM), choose **Use a support invitation**, set a new password and verify that address. Record completion in the case without copying secrets. Verify the original ID and roles were preserved.
