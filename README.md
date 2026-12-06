# node-api

## API reference

Browse the [live API reference](https://137-23-58-36.sslip.io/) or import the [OpenAPI specification](https://137-23-58-36.sslip.io/openapi.json) into Postman or another OpenAPI client. The reference is rendered from [openapi.json](openapi.json), which also documents request and response schemas, authentication, and status codes.

## Oracle Cloud deployment

After [one-time OCI setup](DEPLOYMENT.md#set-up-github-deployments-on-oci), merge the API change into `main` and run [Deploy API to OCI](https://github.com/resourcesatresource/node-api/actions/workflows/deploy-oci.yml). The workflow reports the active commit after production checks pass.

See the [deployment runbook](DEPLOYMENT.md) for manual recovery, rollback, both Netlify apps, MongoDB, email, and the Render fallback.

### Coordinating account and profile updates

Deploy the API and both updated frontends together. The API must be deployed first because both clients use its reset verification and link-order endpoints. Between API and frontend deployments, the existing reset screens cannot verify new reset links, and the old clients cannot explicitly clear optional link fields. Previously issued reset links no longer work and must be requested again. Previously issued login tokens remain valid until they expire; tokens without an expiry remain valid until separately revoked or the signing key is rotated. Newly issued login tokens expire after seven days. Existing non-HTTP(S) connections should be reviewed before rollout; newly created or edited URLs must use HTTP or HTTPS.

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
