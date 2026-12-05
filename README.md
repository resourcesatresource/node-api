# node-api

## API reference

Browse the [live API reference](https://137.23.58.36/) or import the [OpenAPI specification](https://137.23.58.36/openapi.json) into Postman or another OpenAPI client. The reference is rendered from [openapi.json](openapi.json), which also documents request and response schemas, authentication, and status codes.

## Oracle Cloud deployment

Use a verified Node.js 22 build for the VM's architecture, with `node` available at `/usr/local/bin/node`. Create a `node-api` system user and group. Extract the archive of the release commit into `/opt/node-api/releases/<commit>` and run `npm ci --omit=dev` in that directory as an unprivileged user. Point `/opt/node-api/current` at the installed release and install `deploy/oci/node-api.service` in `/etc/systemd/system`.

Create `/etc/node-api.env` owned by `root:root` with mode `0600`. Set `NODE_ENV=production`, `HOST=127.0.0.1`, and `PORT=3000`. Supply `PRODUCTION_DB_URL`, `PRIVATE_JWT_KEY`, `PROJECT_SUPER_USER`, `NODE_MAILER_EMAIL_USER`, and `NODE_MAILER_EMAIL_PASS` from the production service. If the database uses an IP access list, add the VM's reserved IPv4 as a `/32`. Run `sudo systemctl daemon-reload` and `sudo systemctl enable --now node-api`.

Allow TCP `80` and `443` in OCI and the host firewall. Restrict TCP `22` on both firewalls to your public IPv4 and keep TCP `3000` private. Render the HTTP template by replacing `__PUBLIC_IPV4__` with the VM's reserved IPv4, then install it in `/etc/nginx/conf.d/node-api-http.conf`. Create `/var/www/letsencrypt/.well-known/acme-challenge`, run `sudo nginx -t`, and reload Nginx.

With Certbot 5.4 or newer, set `public_ip` to the reserved IPv4 and request a short-lived IP certificate. Use `--dry-run` for the first challenge test, then run the command without it to issue the certificate.

```sh
sudo certbot certonly --webroot --webroot-path /var/www/letsencrypt \
  --preferred-profile shortlived --cert-name "$public_ip" --ip-address "$public_ip"
```

Render the HTTPS template with the same IPv4 and install it in `/etc/nginx/conf.d/node-api-https.conf`. Validate and reload Nginx. Install `deploy/oci/reload-nginx` at `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx` with mode `0755`. Confirm Certbot's renewal timer is active and run `sudo certbot renew --dry-run --run-deploy-hooks`.

From another machine, check the HTTP redirect and trusted HTTPS on `/health-check` and `/api/genres`. Test login, an authenticated request, and the password-reset email and link with a test account. Reboot and verify the services and endpoints again before switching the frontend's API URL. Keep the prior Render URL available through the first successful renewal. For an OCI release rollback, repoint `/opt/node-api/current` to the prior release and restart `node-api`.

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
