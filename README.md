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

## Admin panel

The admin panel is at /admin on the website, for KASSA's own team. Administrators sign in with their normal KASSA account; the API checks the role on every admin request.

- Roles: Support (view the panel, answer support), Finance (also change plans and pricing), Super admin (also manage administrators). The role is `User.adminRole`.
- First super admin: set `KASSA_BOOTSTRAP_ADMIN_EMAIL` on kassa-api to the email of an existing account. On the next start, if no super admin exists, that account becomes one. The setting does nothing afterwards.
- Two-step sign-in: every administrator needs a code from an authenticator app (TOTP) to open the panel or the support inbox, on top of their password. A code opens the panel in that browser for 12 hours or until "Lock panel". Five wrong codes lock it for 15 minutes. Setup gives ten one-time recovery codes. The authenticator secret is stored encrypted with a key derived from `JWT_SECRET`, so changing `JWT_SECRET` means every administrator has to be reset.
- Lost phone: another super admin resets it from /admin/admins. If there is no other super admin, set `KASSA_RESET_ADMIN_TWO_STEP` on kassa-api (see `backend/.env.example`).
- Administrators (/admin/admins, super admins only): add an existing KASSA account by email, change a role or remove admin access. The account's email must be verified. Nobody can change their own access and the last super admin cannot be lowered or removed. A change applies on the person's next request, because the role is read from the database every time.
- Overview (/admin): figures about KASSA itself: sign-ups, businesses on each plan, subscription payments by status, and KASSA's own subscription income by month (Finance and Super admin only). Charts are plain SVG in `src/components/admin/charts.tsx`; there is no chart library.
- Payments (/admin/payments): every subscription payment, with filters and search by business or reference. Finance and super admins can re-check a payment that is still awaiting or was replaced: KASSA asks Monnify again (the same check the business's own "verify" runs) and starts the plan only if Monnify confirms the full amount.
- Accounts (/admin/users): everyone with a sign-in. A super admin can suspend an account (signed out everywhere at once, sign-in refused) and lift it, with a reason. Administrators cannot be suspended until their admin access is removed. The person's business and its records are untouched.
- The panel shows no sales, stock or customer figures for any business. Keep it that way.
- Plans & pricing: plan names, monthly prices, branch and staff limits, features and the quarterly and annual discounts are stored in the database (`SubscriptionPlanTier`, `BillingSetting`) and edited at /admin/plans. The website, the app and checkout all read the same values.
- A change applies to purchases and renewals made after it. Each payment stores the limits and features it bought (`SubscriptionCharge.entitlement`), so a business keeps them until that period ends.
- Businesses (/admin/businesses): search by business name or owner email; a business page shows its owner, current plan and subscription payments. It shows no sales, stock or customer records.
- Manual plans: Finance and super admins can give a business a plan, or more days on the plan it has, without a payment. It is stored as a zero-amount `SubscriptionCharge` with provider `ADMIN`. A grant never cuts short a plan that is running: the same plan is extended, a different plan is refused until the current one ends.
- Every change needs a reason and is written to `AdminAuditLog` (who, what, before and after), shown at /admin/log.

Never commit .env files, database URLs, JWT secrets, payment API keys or signing keys.
