# KASSA subscription billing — Monnify rollout

KASSA subscriptions are the only gateway payments. Store customers pay cash, transfer to a merchant's own bank account, or use the merchant's terminal. Staff confirm receipt; KASSA does not hold, route, settle or automatically verify merchant funds.

## Sandbox setup

1. Keep KASSA_BILLING_LIVE_ENABLED=false and KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED=false.
2. Apply the additive provider migration. Historical Paystack invoices remain recorded, marked PAYSTACK; no historical charges are deleted or converted. Reconcile any outstanding real Paystack invoices before cutover.
3. Use a KASSA-owned Monnify account. Obtain sandbox API key, secret key and contract code from its dashboard. Set MONNIFY_ENVIRONMENT=sandbox. Keep credentials in backend local environment or GCP Secret Manager, never source control or a client app.
4. Set FRONTEND_URL to the mapped HTTPS KASSA origin. Checkout returns to /settings?billing=return. Only server-side verification can grant a paid period.
5. Configure transaction completion notification: https://YOUR_API_HOST/api/v1/payments/monnify/webhook. Sandbox notifications can be unsigned according to Monnify docs; they never grant value without independently querying Monnify. Live requires raw-body HMAC-SHA512. Restrict webhook traffic using the provider's published IP guidance where feasible.
6. Set the contract so gateway fees are borne by KASSA, and under/overpayments are rejected. The server requires exact NGN invoice amount, matching reference, provider transaction reference and PAID status. Confirm these settings and actual paid amount before any live charge.
7. Test with an owner: initiate sandbox checkout, pay, verify, repeat verification and webhook; confirm one period extension. Check non-owner 403, forged webhook, mismatched currency/amount/reference, partial payment, expired zero-payment invoice, network timeout, concurrent requests, and old provider/environment isolation.
8. Production NODE_ENV=production recognizes only live successful charges for entitlements even while sandbox checkout is configured. Test environment permits test entitlements; do not interpret sandbox as commercial paid access. Existing live Paystack periods remain respected through expiry.
9. If initialization times out or returns an ambiguous error, leave the invoice pending. Query the original reference before starting another payment. If provider cannot resolve it, reconcile manually in Monnify; never delete or force-complete an ambiguous invoice. Only a provider-confirmed FAILED/EXPIRED invoice with zero paid amount is automatically replaceable.
10. Refunds, reversals, and partial/overpayments require an operator reconciliation process. No automated refund or revocation of already-granted periods is implemented. Establish that process before live launch.

## Configuration

MONNIFY_ENVIRONMENT=sandbox
MONNIFY_API_KEY=<sandbox key>
MONNIFY_SECRET_KEY=<sandbox secret>
MONNIFY_CONTRACT_CODE=<sandbox contract>
FRONTEND_URL=https://YOUR_WEB_HOST
KASSA_BILLING_LIVE_ENABLED=false
KASSA_SUBSCRIPTION_FEATURE_GATES_ENABLED=false

After successful sandbox and browser validation, configure production Monnify keys and contract, live webhook and monitoring, reconcile legacy pending charges, then explicitly set MONNIFY_ENVIRONMENT=live and KASSA_BILLING_LIVE_ENABLED=true. Enable feature gates separately after checking all existing businesses and verified live entitlements. Existing data is not deleted when a subscription expires. New branch/invitation creation and invite acceptance check capacity within a serializable transaction. Staff already added before expiry remain; pending invitations must fit current tier when accepted.

## Catalog (NGN)

| Tier | Branches | Staff excluding owner | Monthly | Quarterly | Annual |
| --- | ---: | ---: | ---: | ---: | ---: |
| Starter | 1 | 3 | 2,000 | 5,400 | 19,200 |
| Growth | 2 | 10 | 5,000 | 13,500 | 48,000 |
| Business | 5 | 25 | 10,000 | 27,000 | 96,000 |
| Enterprise | 10 | 50 | 18,000 | 48,600 | 172,800 |

Terms 30/90/365 days. A renewal or a move to a smaller plan queues after the current paid period. An upgrade to a bigger plan starts at once and the unused value of the old plan is converted into extra days. Manual renewal only. The four premium features are customer management, reports, gross profit and data export. Legacy paid periods retain historical plan entitlements. No merchant payment integration. The mobile app uses the same Monnify checkout: it sends returnTo=app so the payment page returns to /billing/app-return, which hands back to the app, and the app verifies the invoice when it comes back to the foreground.

## API
GET /api/v1/billing/status?businessId=UUID
POST /api/v1/billing/initialize { businessId, planCode, returnTo?: 'web' | 'app' }
POST /api/v1/billing/verify { businessId, reference }
POST /api/v1/payments/monnify/webhook

All billing endpoints require business owner authorization. Only the Monnify webhook is public, with verification as above.

Official docs:
- https://developers.monnify.com/docs/collections/one-time-payments/checkout-api
- https://developers.monnify.com/docs/collections/manage-payments/verify-transactions
- https://developers.monnify.com/docs/webhooks
- https://developers.monnify.com/docs/live
