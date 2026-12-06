# KASSA backend

NestJS API with Prisma 7, PostgreSQL 16 and private Google Cloud Storage receipts. The backend supports authentication and remembered sessions, password recovery, businesses, branch/role permissions, staff invitations, inventory, sales, offline synchronization, customers, reports, expenses, disputes, support and subscription billing.

Merchant payments are direct to the merchant with staff confirmation; there is no connected bank feed or merchant settlement service. Monnify collects only KASSA subscription fees. Password recovery requires a configured Resend sender. Automated conflict resolution for offline price/stock changes and automated billing refunds/proration are not implemented.

## Local development

Use Node.js 24 and PostgreSQL 16. Set up a local database and edit backend/.env (copy .env.example only if .env does not exist). Set DATABASE_URL, FRONTEND_URL and a random JWT_SECRET of at least 32 characters. Never commit or share real credentials.

```cmd
npm ci
npx prisma migrate deploy
npm run db:generate
npm run start:dev
```

Default local port 3001. API health: /api/v1/health. Database health: /api/v1/health/database. Swagger: /api/docs.

Use npx prisma migrate dev only when authoring schema changes in an intended development database. Commit migrations. Use migrate deploy to apply existing migrations to development, CI or production.

## Validation

```cmd
npm run build
```

Generates the Prisma client, runs the existing service/unit regression suites and compiles Nest. These tests use mocks; a successful build alone does not verify database isolation or live external services.

### HTTP security regression suite

This suite starts the real Nest application on an ephemeral loopback port and exercises actual HTTP routes using Prisma/PostgreSQL. It creates uniquely named synthetic accounts, two separate businesses and test transactions. It never truncates tables or contacts payment, email or receipt providers. Use only a disposable database named kassa_security_test; the runner rejects any other database name or non-loopback host. A loopback proxy could still reach a remote server, so never use a production proxy or credentials. Fixtures remain in this disposable database.

For the existing local Docker PostgreSQL container, run from backend/ in Windows CMD (create the test database once; if it already exists, skip the creation command):

```cmd
docker exec kassa-postgres-dev createdb -U postgres kassa_security_test
set DATABASE_URL=postgresql://postgres:YOUR_LOCAL_PASSWORD@127.0.0.1:5434/kassa_security_test?schema=public
npx prisma migrate deploy
npm run db:generate
set KASSA_SECURITY_TEST_DATABASE_URL=%DATABASE_URL%
npm run test:security
set KASSA_SECURITY_TEST_DATABASE_URL=
set DATABASE_URL=postgresql://postgres:YOUR_LOCAL_PASSWORD@127.0.0.1:5434/kassa_dev?schema=public
```

The test suite covers invalid JWTs and claims, privilege injection, business/branch separation, foreign product/customer/sale/expense IDs, restricted billing and support, session revocation and offline replay without duplicate inventory deductions. GitHub Actions provisions its own PostgreSQL 16 service and applies all migrations before running this suite.

## Production setup

The API runs on Cloud Run, using a dedicated runtime service account for Cloud SQL and the private receipts bucket. The migration job uses separate database credentials and runs committed migrations before the API deployment. Secret Manager supplies JWT_SECRET, DATABASE_URL and provider credentials. Configure CLOUD_SQL_INSTANCE for the deployed container's private Cloud SQL proxy, GCS_BUCKET_NAME for receipts, FRONTEND_URL for the public web origin, and PORT=8080 on Cloud Run.

For subscription billing see [SUBSCRIPTION_BILLING_SETUP.md](SUBSCRIPTION_BILLING_SETUP.md). Resend requires RESEND_API_KEY, PASSWORD_RESET_FROM (verified sender), and PASSWORD_RESET_ORIGIN (trusted HTTPS web origin). Do not activate billing or feature gates until verified.

Access tokens expire after 15 minutes; remembered sessions use opaque hashed tokens with absolute expiry. Password reset and change revoke remembered sessions and invalidate prior access tokens. Explicit logout revokes the remembered session; an already-issued short-lived access token can remain valid until expiry unless revoked by password change/reset or account closure. Authorization is enforced in the backend, not only by hidden UI controls. Tenant and branch permissions differ by role; business-wide permissions are intentional where defined by the API.

Cloud Build is the deployment mechanism. Never run migrate dev against production or clear financial records to recover a failed deployment.
