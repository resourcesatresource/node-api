# node-api

## API reference

Browse the [live API reference](https://137-23-58-36.sslip.io/) or import the [OpenAPI specification](https://137-23-58-36.sslip.io/openapi.json) into Postman or another OpenAPI client. The reference is rendered from [openapi.json](openapi.json), which also documents request and response schemas, authentication, and status codes.

## Oracle Cloud deployment

See the [deployment runbook](DEPLOYMENT.md) for the API, both Netlify apps, production database, email, and Render fallback.

Use a verified Node.js 22 build for the VM's architecture, with `node` available at `/usr/local/bin/node`. Create a `node-api` system user and group. Extract the archive of the release commit into `/opt/node-api/releases/<commit>` and run `npm ci --omit=dev` in that directory as an unprivileged user. Point `/opt/node-api/current` at the installed release and install `deploy/oci/node-api.service` in `/etc/systemd/system`.

Create `/etc/node-api.env` owned by `root:root` with mode `0600`. Set `NODE_ENV=production`, `HOST=127.0.0.1`, and `PORT=3000`. Supply `PRODUCTION_DB_URL`, `PRIVATE_JWT_KEY`, `PROJECT_SUPER_USER`, `NODE_MAILER_EMAIL_USER`, and `NODE_MAILER_EMAIL_PASS` from the production service. If the database uses an IP access list, add the VM's reserved IPv4 as a `/32`. Run `sudo systemctl daemon-reload` and `sudo systemctl enable --now node-api`.

Allow TCP `80` and `443` in OCI and the host firewall. Restrict TCP `22` on both firewalls to your public IPv4 and keep TCP `3000` private. The public API hostname `137-23-58-36.sslip.io` resolves to the VM's reserved IPv4. Render `deploy/oci/nginx-http.conf.template` with the hostname in `__PUBLIC_HOST__`, install it in `/etc/nginx/conf.d/node-api-host-http.conf`, then create `/var/www/letsencrypt/.well-known/acme-challenge`, run `sudo nginx -t`, and reload Nginx.

With Certbot 5.4 or newer, set `public_host` to the API hostname and `public_ip` to the reserved IPv4. Request the short-lived certificate for both identifiers. Add `--dry-run` to test the challenge before issuing it.

```sh
sudo certbot certonly --webroot --webroot-path /var/www/letsencrypt \
  --preferred-profile shortlived --cert-name "$public_host" \
  -d "$public_host" --ip-address "$public_ip"
```

Render `deploy/oci/nginx-https.conf.template` with the hostname in `__PUBLIC_HOST__` and the Certbot lineage name in `__CERTIFICATE_NAME__`. Install it in `/etc/nginx/conf.d/node-api-host-https.conf`, then validate and reload Nginx. Install `deploy/oci/reload-nginx` at `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx` with mode `0755`. Confirm Certbot's renewal timer is active and run `sudo certbot renew --dry-run --run-deploy-hooks`.

### Releases

Pushes publish source to GitHub. OCI releases run over SSH. Archive the selected Git commit, upload and extract it into `/opt/node-api/releases/<commit>`, and install its locked production dependencies. Point `/opt/node-api/current` to the new release and run `sudo systemctl restart node-api`. Verify `/health-check` and `/api/genres` over public HTTPS. To roll back, point `current` to the previous release and restart `node-api` again. The tag-triggered CircleCI workflow sends its deploy hook to Render.

Netlify builds the API base URL into each frontend. Set the Movies Genres production `VITE_REACT_APP_BASE_URL` to `https://137-23-58-36.sslip.io` and ConnectWM production `REACT_APP_API_BASE_URL` to `https://137-23-58-36.sslip.io/api/`, then rebuild the affected site. Test login and a read request after a client cutover. The hostname also works in browsers that reject direct IP connections.

### Repair duplicate customer records

Customer records must be unique per user. Before rolling out this fix, deploy the new code while application writes are stopped, back up the database, and run the reconciliation command against the intended database (set `NODE_ENV=production` for the production database):

```sh
node scripts/reconcile-customers.js
```

This dry run reports duplicate users, the proposed canonical customer, connection counts, and conflicts. Review and resolve all conflicts before continuing. With all application writers still stopped, run:

```sh
node scripts/reconcile-customers.js --apply --backup=/secure/path/customer-duplicates.json
```

The backup file must not already exist. The command saves the original duplicate documents, merges connections while preserving their IDs, removes duplicate customer documents, and creates a unique index on `userId`. It aborts before writing if any conflicting fields or connection IDs are found. Keep writes stopped until the command and index creation succeed. If interrupted, retain the backup and rerun the dry run before proceeding. Restore using the database backup if necessary. Verify the affected profile and connection add/edit/delete flows before resuming traffic. The API also creates or verifies this unique index on startup, and refuses to start if existing duplicates or an incompatible index prevent enforcement.

## [0.0.28]

- Add Oracle Cloud deployment configuration (`deploy/oci/*`), `137-23-58-36.sslip.io` HTTPS hostname support, and [DEPLOYMENT.md](DEPLOYMENT.md) runbook covering the API, Netlify frontends, MongoDB migrations, email, and Render fallback.
- Publish the OpenAPI 3.0.3 specification (`/openapi.json`) and live HTML API reference (`/`).
- Add customer profile `bio` (`PATCH /api/customers/me`), expose `username` on public customer profiles, and add edit connection (`iconName`) and profile image upload, normalization, removal, and user list serialization support.
- Prevent duplicate customer records with idempotent `POST /api/customers`, one-time user creation initialization, a unique `customers.userId` startup index, and the `scripts/reconcile-customers.js` repair workflow.
- Upgrade runtime to Node.js 22 and Nodemailer 8, configure `trust proxy` and `FRONTEND_URL` reset links, batch genre author lookups, and update dependencies (#19–#27).

## [0.0.27]

- [Feature]: Add routes for username. (#18)
- [Fix]: Reset link valid only for one time.

## [0.0.26]

- [Feature]: Add route for deleting customer's connection. (#17)

- [Added-#15]: Route for health check (#16)

## [0.0.24-rc-6]

- Restrict user from making excessive reset password request.

## [0.0.24-rc-5]

- Genre listing route now returns author details.

## [0.0.24-rc-4]

- Now the `auth` middleware can read token from request body.
- New route to verify `accessToken`.

## [0.0.24-rc-3]

- Now the token will be expired in 1hr after its creation.
- Now we log raw captured errors in the `dev` environment.

## [0.0.24-rc-2]

- Added route for supporting reset password

## [0.0.24-rc-1]

- Fixed authorization middleware using outdated config

## [0.0.24-rc-0]

- Added new route GET route for admin requester list
- Updated routes for requiring super admin access

## [0.0.23]

- Added new route for changing user password
- Improved error handling and dev support

## [0.0.23-rc-0]

- Added new field in genre to store author context
- User can now delete genre if they are author

## [0.0.23]

- Customers route for create, update and get connections
- User routes simplified with better error handling

## [0.0.22]

- Authentication route simplified with proper error handling and response
- Logger middleware is added for development support

## [0.0.21]

- Genre routes are organized with better error support
- Deployment will only be triggered with version update
