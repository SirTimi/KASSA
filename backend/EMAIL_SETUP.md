# cPanel SMTP and email verification

Create a dedicated mailbox in cPanel Email Accounts. Use Connect Devices / Set Up Mail Client to get its outgoing server hostname and port. Use the full mailbox email and password. Port 465 uses implicit TLS; 587 requires STARTTLS. Never use port 25 or disable certificate validation.

Backend environment (example values only):

```env
SMTP_HOST=mail.example.com
SMTP_PORT=465
SMTP_USER=no-reply@example.com
SMTP_PASSWORD=YOUR_MAILBOX_PASSWORD
SMTP_FROM=no-reply@example.com
PASSWORD_RESET_ORIGIN=https://YOUR_KASSA_DOMAIN
KASSA_EMAIL_VERIFICATION_ENABLED=false
```

SMTP_FROM defaults to SMTP_USER and must be an email address permitted by the mailbox provider. In Cloud Run configure SMTP_PASSWORD through Secret Manager with access for the API service account, and set the other variables on kassa-api, not the web or migration services. Local HTTP reset origin may be http://localhost:3000. Remove old Resend bindings only after SMTP is validated. Check SPF/DKIM/DMARC in cPanel Email Deliverability and inbox delivery. SMTP acceptance does not guarantee delivery.

The additive migration does not mark existing accounts verified. New self-registered accounts are flagged for verification; enforcement is disabled by default. When enabled, those accounts cannot use business endpoints until verified, even with a valid JWT. Existing accounts and invitation-created accounts are not retroactively blocked. Native apps have no verification UI yet: keep the flag off in shared production until compatible rollout is approved. Test the enabled flow on local or isolated staging first. A new code expires after 10 minutes, replaces the old code, permits five attempts, and is limited to one send per minute/five sends per hour per account. Codes are HMAC-protected using JWT_SECRET and bound to email/account/auth version. Changing JWT_SECRET invalidates outstanding codes. Password reset uses the existing one-time link, expires in 30 minutes and revokes sessions. SMTP errors never expose credentials/codes.

The new exact Nodemailer version is pinned in the lockfile, but its integrity digest must be obtained from the npm registry before merging. Run npm view nodemailer@10.6.4 dist.integrity and add the returned digest to the nodemailer lock entry (never guess it). Then run npm ci, migrate deploy, npm run build and the separate HTTP security suite. Test actual SMTP delivery, verification and password reset on an isolated account. No production secrets are needed in CI.
