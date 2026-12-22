# GlobyEdu OS — Authentication & Authorization Overview

This document describes the authentication, multi-tenant, and RBAC architecture implemented in the repository.

Key components
- Backend: Express routes and middleware under `backend/`.
- Production data: Firebase Admin SDK and Firestore; production file storage uses Cloudflare R2.
- Tokens: short-lived JWT access tokens and rotating refresh tokens. Production refresh sessions are stored in Firestore with hashed tokens; the Prisma adapter also stores refresh-token hashes when that adapter is selected.

Flow summary
- Login uses the role-appropriate auth endpoint; the server validates the account and returns an access token and refresh token.
- Protected API requests use the access token. Refresh rotates the refresh token and persists the new hash for revocation.
- Logout revokes the associated session and clears the refresh cookie.
- Password recovery uses a one-time email token.

Multi-tenant
- School records, users, and other tenant data are associated with a school/tenant identifier. Backend authentication and tenant middleware enforce the caller's school scope.

RBAC
- Role checks are enforced by backend authentication and role middleware. Firebase claims and frontend routing alone do not grant platform-admin access.

Security notes
- Passwords are hashed with `bcrypt` (configurable rounds).
- Tokens are signed using secrets from environment variables found in `backend/config/auth.config.js`.
- Transactional email uses Brevo when configured, otherwise Resend. If neither is configured, sending is skipped and reported as a failure.

## Production Configuration

Set production values through the deployment secret manager; do not copy local
credentials. Production requires `NODE_ENV=production`,
`DATA_STORE_MODE=firebase`, `FIREBASE_PROJECT_ID`, and Firebase Admin service
account fields `FIREBASE_CLIENT_EMAIL` plus `FIREBASE_PRIVATE_KEY`, or explicitly
provisioned Application Default Credentials. It also requires distinct,
strong, non-default `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values and a
canonical HTTPS `APP_URL`.

The browser Firebase configuration (`FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`,
`FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`) is public configuration, not an Admin
credential. `CORS_ORIGINS` is needed for browser origins outside the built-in
GlobyEdu domain allowlist. `COOKIE_DOMAIN` is optional; the production refresh
cookie is HttpOnly, Secure, and SameSite=Strict, so the browser app and API must
be same-site.

Production and Firebase-backed development startup require all four browser
fields above. Startup reports the missing variable names without exposing
values. `FIREBASE_STORAGE_BUCKET` and `FIREBASE_MESSAGING_SENDER_ID` are
optional client fields and are not required for Authentication.

Production file uploads require `CLOUDFLARE_R2_ACCOUNT_ID`,
`CLOUDFLARE_R2_ENDPOINT`, `CLOUDFLARE_R2_ACCESS_KEY_ID`,
`CLOUDFLARE_R2_SECRET_ACCESS_KEY`, and `CLOUDFLARE_R2_BUCKET`.
`CLOUDFLARE_R2_PUBLIC_URL` is optional because private assets use signed URLs.

Transactional and contact email use the shared provider service. Brevo is first
when `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` are configured; Resend uses
`RESEND_API_KEY` and `RESEND_FROM_EMAIL` as the configured alternative and
fallback for Brevo client rejections, not ambiguous server/network failures.
The Contact form also requires `CONTACT_EMAIL`. Contact requests are limited
in-process to five per client IP per 15 minutes; multi-instance deployments
should add edge-level rate limiting. Provider acceptance does not verify inbox
delivery. The domain owner must provide verified sender identities and DNS
records; none should be invented or committed here.

## Current development login flow

- The marketing SPA keeps the role-selection experience for Super Admin, School Authority, Teacher, and Student.
- Existing development email/password logins use `/api/v1/auth/platform-login` for Super Admin and `/api/v1/auth/school-login` for school users.
- JSON fallback authentication is for local development and isolated QA only; production requires the configured Firebase data store.
- The frontend stores the returned access token for the current development architecture. Passwords are never stored by the frontend.

## Teacher invitations

- The School Authority Teachers section offers an invitation form for Firebase-backed schools. It creates a Firebase Authentication account with a random temporary password and tenant-linked `users` and `teachers` records; the temporary password is never returned to the frontend.
- The setup email contains a Firebase email-verification link and a short-lived, single-use password-setup link. The setup token is stored by hash and bound to the teacher, school, Firebase UID, and email. Resending revokes the previous unused token.
- Invitation state is stored on both tenant-linked records. A successful provider response is recorded as `provider_accepted` with delivery `unconfirmed`; it does not claim that the message reached the recipient. Provider errors are recorded as failed, and the saved account remains available for a safe retry through **Resend invite**.
- Duplicate school emails and emails already present in Firebase Authentication are rejected. Invitation creation and resend are restricted to the authenticated school tenant and School Authority role; cross-tenant operations are rejected.
- Teacher invitations require Firebase-backed school storage. In JSON fallback mode, the dashboard reports that invitations are unavailable and does not send an email. Teacher password sign-in also requires the Firebase authentication path; local JSON QA data alone does not enable it.

## Isolated local QA

- This section is for local development only and is not part of production startup or deployment.
- The tracked `scripts/start-local-qa.ps1` launcher runs the isolated JSON QA server on port 4001. It requires QA data under `%LOCALAPPDATA%\\GlobyEdu-QA` or an explicit `GLOBY_QA_HOME`; provision that data with the repository's existing `npm run qa:provision` command before starting the server. Isolated QA serves the current frontend source rather than a potentially stale `dist/frontend` build.
- The launcher requires data paths inside the external QA home, refuses an occupied port, and clears external Firebase and email configuration for the QA process. Local QA cannot verify real Firebase teacher sign-in or email delivery.
- Do not use repository data or production services for local QA. Do not interpret local QA results as production verification.
- Normal local development starts the backend on port 4000 and loads `backend/.env`; it serves current frontend source assets even when `dist/frontend` exists. Port 4001 remains isolated QA and intentionally has no Firebase client configuration.

## Isolated Firebase test environment

No dedicated Firebase test launcher or test credentials are included in the repository. Do not reuse the JSON isolated-QA launcher for Firebase testing: that launcher deliberately clears every external-service variable and requires `DATA_STORE_MODE=json`.

For a dedicated non-production Firebase test:

1. Create or use a separate Firebase project that is not the production project.
2. Enable Email/Password and Google providers in Firebase Authentication.
3. Add only the intended local/test origins to Firebase Authentication authorized domains, such as an explicit localhost or a dedicated test-host domain. Do not add production domains unless an operator intentionally authorizes the test app under the project security review.
4. Configure the OAuth consent screen and OAuth 2.0 web client in the Google Cloud project associated with the test Firebase project. Keep the app in testing mode and add only approved test users if Google OAuth restricts access.
5. Use separate test Firestore data and Firebase Authentication users. Do not connect this environment to production Firestore, production R2, Paystack, or production accounts.

Required frontend runtime names:

- `FIREBASE_API_KEY`
- `FIREBASE_AUTH_DOMAIN`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_APP_ID`

Optional frontend configuration:

- `FIREBASE_STORAGE_BUCKET`
- `FIREBASE_MESSAGING_SENDER_ID`

Required backend names:

- `DATA_STORE_MODE=firebase`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`, or an explicitly provisioned `GOOGLE_APPLICATION_CREDENTIALS` plus matching Application Default Credentials

The application does not require or recognize a separate test-project variable. An operator must explicitly set `FIREBASE_PROJECT_ID` to the approved test project for every process. Development Firebase mode now fails closed if `DATA_STORE_MODE=firebase` has no explicit project or no usable Firebase Admin credentials. Isolated QA mode continues to reject every external-service variable and cannot silently switch to Firebase.

Confirm project selection before testing:

- Start only with a fresh process environment and verify startup reports the approved test project.
- Call `GET /config/firebase.js` and confirm only public test-project values are returned.
- Confirm Firebase Admin initialization reports the same test project ID.
- Confirm every Firestore document uses test-school tenant IDs, not a production school ID.
- Do not trust the browser project ID or frontend routing as proof of backend authorization.

Minimum test records:

- Two dedicated test school/tenant records with distinct School IDs.
- One active School Authority in test school A with matching Firebase UID, email, role, and school membership.
- One active provisioned Teacher in test school A with completed invitation/password setup, matching Firebase UID and verified email, active teacher roster record, Teacher role, and school membership.
- One unprovisioned or pending Teacher that must not link or sign in.
- One inactive account.
- One mismatched email/UID record.
- One Teacher belonging to test school B used to verify cross-school rejection.
- One Student account that must remain excluded from Google login and linking.
- One Super Admin account on the separate password-only flow.

Safe live-test sequence, only after explicit approval:

1. Test the existing email/password login for School Authority and Teacher.
2. Test School Authority Google Sign-In with the approved test account.
3. Test Teacher password setup and Google provider linking with the provisioned test account.
4. Test the negative and cross-school cases.
5. Verify Student Google Sign-In and linking are unavailable.
6. Verify Super Admin has no Google control and remains on its separate login flow.
7. Verify logout and session revocation for successful test accounts.

Cleanup procedure:

- Remove test Firebase Authentication users.
- Remove test users, teacher roster records, tenant records, refresh sessions, and audit records from the test Firebase project.
- Remove test OAuth test users and revoke test OAuth credentials if they are no longer needed.
- Do not delete or restore repository data stores or protected JSON files.
- Retain no test credentials or private keys in repository files or chat logs.

## Firebase readiness

- Firebase web configuration is served at runtime from `GET /config/firebase.js` using `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, and `FIREBASE_APP_ID`; `FIREBASE_STORAGE_BUCKET` and `FIREBASE_MESSAGING_SENDER_ID` are optional. The production build also writes the same public values into its config asset. The backend runtime route takes precedence when the app is served by the backend.
- Firebase Admin uses `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` on the backend only. The private key is never sent to the browser.
- Firebase email/password and Google client helpers use the runtime-loaded public web configuration. Google sign-in is offered only for School Authority and Teacher roles. Teachers must complete invitation/password setup and link Google to their existing Firebase identity; the backend verifies the linked provider, active teacher roster, school, and UID. Student login methods are unchanged, and Student Google sign-in is rejected by the backend. Super Admin remains on its separate password login.
- `POST /api/v1/auth/firebase-login` verifies the Firebase ID token server-side, requires the requested School ID, and resolves a unique active user record with matching email, tenant, and authorized role. Existing UIDs cannot be reused across school records, ambiguous account matches are rejected, and an existing conflicting Firebase UID is not overwritten. The endpoint never creates a GlobyEdu account or grants a role from client input. Firebase claims and frontend routes cannot grant Super Admin access.
- Protected API routes continue to use JWT or development mock tokens, and now accept verified Firebase bearer tokens when Firebase Admin is configured.
- The browser Firebase client uses Firebase Authentication only; structured data and files are accessed through backend APIs. `firestore.rules` denies direct client access to private data and `storage.rules` denies direct client access to all Firebase Storage objects. Backend Firebase Admin SDK operations bypass these client rules, while production files use Cloudflare R2.
- Permanent account deletion requires the exact account identifier for Firebase, JSON-fallback, and Prisma storage. Firebase deletion records a retryable Firestore cleanup job before deactivating the account, removing sessions, deleting the Auth identity, and deleting account records. Failures leave the job in progress so an authorized retry can resume. Referenced R2/Firebase Storage objects are retained for every storage provider; deletion responses return the retained file paths, `fileRetentionStatus: "retained_pending_policy"`, and `completeErasure: false`. This describes completed account-record cleanup, not complete data erasure. A data-protection owner must approve a retention period and cleanup process before retained files are removed or complete erasure is claimed.

## One-time production Super Admin bootstrap

The repository does not seed production Super Admins. To initialize the first Firebase-backed platform administrator, provide these backend environment variables through the deployment secret manager or a secured operator shell:

- `DATA_STORE_MODE=firebase`
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` (or an explicitly provisioned Application Default Credential)
- `INITIAL_SUPER_ADMIN_EMAIL`
- `INITIAL_SUPER_ADMIN_PASSWORD` (at least 12 characters with uppercase, lowercase, number, and symbol)
- `INITIAL_SUPER_ADMIN_BOOTSTRAP_SECRET` (at least 32 characters and different from the password)
- Optional `INITIAL_SUPER_ADMIN_NAME`

After checking that no Super Admin exists, an operator must manually run `npm run bootstrap:super-admin -- --confirm` from the project root. The command is not run at server startup and is not exposed over HTTP. It creates the Firebase Authentication account, assigns `super_admin` claims, writes the matching Firestore user and audit record in a transaction, and removes the Auth account on a failed Firestore commit when cleanup is possible. If rollback cannot be confirmed, it leaves a recovery lock and exits with an error. After successful initialization, remove the bootstrap variables from the environment and rotate/remove the bootstrap secret. The bootstrap cannot be repeated after completion.

For one orphaned platform administrator, the separate `npm run recover:orphaned-super-admin -- --email=admin@example.com --confirm-orphan-recovery` command requires an authorized operator to configure `ORPHANED_SUPER_ADMIN_RECOVERY_SECRET` (at least 32 characters, distinct from the bootstrap secret and administrator password), `INITIAL_SUPER_ADMIN_PASSWORD`, and the Firebase production settings through the deployment secret manager. The email must exactly match the sole existing platform-level Firestore admin record, and the password must verify against its existing hash; recovery never changes that hash. It refuses ambiguous records, tenant-assigned records, conflicting Auth identities, other claimed Super Admins, and replay locks. It updates the existing record, repairs platform claims, writes an audit event, and rolls back or leaves a recovery-required lock on uncertain failures. It is operator-invoked only and is never run at server startup. Do not run it before an authorized operator verifies the target identity.

## Restore a missing Super Admin Firestore record

When the existing Firebase Authentication identity is intact but its Firestore
platform-admin document is missing, an authorized operator may use
`npm run restore:existing-super-admin-record -- --email=admin@example.com --uid=EXISTING_FIREBASE_UID --confirm`.
This is a one-time production-only operation and is not run at server startup.
The supplied email must match `INITIAL_SUPER_ADMIN_EMAIL`; the supplied UID and
email must resolve to the same enabled, email-verified Firebase Authentication
account, whose existing custom claims must already identify a tenantless Super
Admin. The operation refuses other Super Admin identities, any existing or
conflicting Firestore record, a prior restoration lock, or a Firebase project
mismatch. It never creates or modifies an Auth account or its claims.

The operator must confirm with `--confirm`, retype the supplied UID at an
interactive prompt, and enter the current Firebase password in a masked
terminal prompt. The command verifies that password against the
specified Firebase identity, hashes the same password with the configured
bcrypt settings, and verifies the generated hash before writing. Firebase's
password sign-in endpoint may update sign-in metadata and issues transient
tokens; the implementation discards token fields and never stores or logs the
password. Multifactor-required accounts are refused for a separate approved
operator process. A Firestore transaction creates the missing document, a
permanent replay lock, and the audit event together. If the transaction outcome
cannot be confirmed as fully committed or fully absent, the command stops for
operator review and does not attempt a compensating delete. Firebase
Authentication and Firestore cannot share a transaction; schedule restoration
while password, email, account-status, and claims changes are paused.

The command requires the production Firebase settings, `FIREBASE_API_KEY`,
`FIREBASE_PROJECT_ID`, and `INITIAL_SUPER_ADMIN_EMAIL` through the deployment
secret manager or secured operator environment. Do not place the current
password in command-line arguments, environment variables, or shell history.

### Restoration lock reconciliation

The replay lock at `system/existing-super-admin-record-restoration` is
permanent and must not be deleted casually. If a future Firestore Super Admin
record is missing, the operator must stop, preserve the current lock, audit
documents, and transaction evidence, and perform the following
change-controlled reconciliation instead of retrying automatically:

1. Verify the same existing Firebase Authentication account by its known UID
   and configured email. Confirm the account is enabled, email-verified,
   tenantless, and has valid `super_admin` claims. Do not create an account,
   reset a password, or change claims as part of reconciliation.
2. Verify that the target `users/platform:<configured-email>` document is
   actually absent and that no other Firestore user has the same email, UID,
   or Super Admin identity.
3. Inspect the existing restoration lock and matching audit events. If a lock,
   user record, and audit form a consistent completed set, restoration already
   succeeded and no rerun is warranted even if an earlier operator received an
   uncertain response.
4. If no restoration documents exist and no completed audit is present, verify
   that the transaction outcome was not committed elsewhere, then preserve the
   original evidence and escalate for an authorized, separately reviewed
   recovery transaction. Do not delete partial records or try to repair them
   by overwriting data.
5. If a user, lock, and audit are partially present or disagree, treat the
   outcome as uncertain. Stop; do not add a second account, delete any record,
   or remove the lock.
6. For a genuinely legitimate second restoration after a confirmed later
   deletion, reconciliation and replay-lock removal must be performed manually
   under an incident/change record. The operator must remove or supersede only
   that lock, create a separate reconciliation audit, serialize execution with
   all other operators, and rerun the restoration once. The command's normal
   transaction will recreate a completed lock and audit.

There is no automated lock-reset command, and direct `--confirm` retries must
not be used to bypass the lock. Replay protection remains in place unless an
authorized reconciliation explicitly validates that all prior outcomes are
resolved and a legitimate restoration is required.

Copy `.env.example` to `.env` and provide the Firebase values before enabling Firebase authentication. Leave them blank during local fallback development.

Developer notes
- Prisma client is wrapped at `backend/config/prisma.client.js` and gracefully falls back if `@prisma/client` is not installed.
- Migrations are not applied automatically; copy `database/prisma/.env.example` to set up local DB.
