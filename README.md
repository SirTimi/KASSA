# KASSA

KASSA is a business management platform for inventory, sales, expenses, staff and reporting. Merchants receive customer payments directly; KASSA records cash and staff-confirmed bank/POS payments. Monnify is used only for KASSA software subscription fees.

## Repository

| Directory | Purpose |
| --- | --- |
| root / src/ | Next.js web application and authenticated API proxy |
| backend/ | NestJS API, PostgreSQL, Prisma migrations and regression tests |
| mobile/ | Expo mobile application (native release work deferred) |
| .github/workflows/ | Pull request and main branch validation |
| cloudbuild.yaml | Google Cloud production build and deployment |

## Local web and backend

Use Node.js 24, npm, Git and PostgreSQL 16. Create a local development database (not production). Copy the environment examples only if the corresponding environment files do not already exist.

From the repository root, in Windows CMD:

```cmd
copy .env.example .env.local
cd backend
copy .env.example .env
```

Set DATABASE_URL and a random JWT_SECRET in backend/.env. The frontend .env.local uses KASSA_API_URL=http://127.0.0.1:3001. See [backend setup](backend/README.md).

Backend terminal:

```cmd
cd backend
npm ci
npx prisma migrate deploy
npm run db:generate
npm run start:dev
```

Web terminal, from the root:

```cmd
npm ci
npm run dev
```

Web: http://localhost:3000. API: http://localhost:3001/api/v1. Local Swagger: http://localhost:3001/api/docs.

## Validate before merging

Run npm run build in backend/ (regression tests and Nest compilation) and at the repository root (web production build). Run the dedicated HTTP security suite with a disposable local PostgreSQL database as described in backend/README.md. GitHub Actions runs these checks for PRs targeting main and pushes to main, with a temporary PostgreSQL service for the security tests.

No production secrets are required in GitHub Actions. In repository settings, require the backend and web checks to pass before merging to main where branch protection is available.

## Production

Production uses Google Cloud Run (kassa-api and kassa-web), Artifact Registry, Cloud SQL PostgreSQL, private Cloud Storage for receipts, Secret Manager and Cloud Build. The existing main-branch trigger builds and pushes images, applies committed migrations with kassa-migrate, deploys the API, checks API/database health, then deploys and checks the web application. Do not create a second deployment pipeline or use development migrations in production.

The trigger and service configuration are managed in Google Cloud, outside Git. Keep one production release in flight at a time; do not merge another deployment while the previous one is active. Confirm build status and live health after merge. GitHub CI is not a substitute for production smoke tests.

See [subscription billing setup](backend/SUBSCRIPTION_BILLING_SETUP.md) for Monnify. Configure [cPanel SMTP](backend/EMAIL_SETUP.md) for password recovery and email verification. Live billing and subscription feature gates must remain off until approved sandbox, live payment and entitlement validation. No merchant payment gateway, wallets or settlement processing.

Never commit .env files, database URLs, JWT secrets, payment API keys or signing keys.
