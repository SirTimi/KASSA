# KASSA mobile app

The Expo (React Native) app for cashiers and owners. It talks to the KASSA API and keeps an offline queue of cash sales on the phone.

- Android package and iOS bundle ID: `com.kassa.pos`
- Expo account: `e15technologies` (project ID is in `app.json`)
- Link scheme: `kassa`

## Run it locally

You need Node 22.

```bash
npm install
cp .env.example .env      # Windows: copy .env.example .env
npx expo start
```

Set `EXPO_PUBLIC_KASSA_API_URL` in `.env` to an API address that ends in `/api/v1`. The camera, offline storage and secure sign-in need a development build or a real device; they do not all work in a browser.

`.env` is for local runs only and is never committed.

## Build with EAS

Builds do not read your local `.env`. Their settings come from the `env` block of each profile in `eas.json`:

| Setting | What it is for |
|---|---|
| `EXPO_PUBLIC_KASSA_API_URL` | The API the app talks to |
| `EXPO_PUBLIC_KASSA_WEB_URL` | The web app address used in staff invitation links |
| `EXPO_PUBLIC_KASSA_SUPPORT_PHONE`, `_WHATSAPP`, `_EMAIL`, `_HOURS` | Optional contacts shown on the Help screen; add them to `eas.json` when approved contacts exist |

```bash
npx eas-cli login
npx eas-cli build --profile preview --platform android      # APK to install on a phone for testing
npx eas-cli build --profile production --platform android   # .aab for Google Play
npx eas-cli build --profile production --platform ios       # needs an Apple Developer account
```

The first Android build creates the signing key for `com.kassa.pos` and stores it in the Expo account. Every later Play Store update must be signed with that same key.

Version numbers for store builds are kept by EAS and go up by one on each production build.

## Plans: sold only in an Android build shared directly

An Android APK shared directly (the `preview` profile) lets an owner pick a
plan under Settings > Subscription & Billing and pay on the payment provider's
page. The iPhone app and the Google Play build show the current plan and
billing history only: no plan list, no prices, no way to pay and no wording
that points anywhere to buy. Apple and Google Play both require a digital
subscription sold in an app they distribute to go through their own billing.

The decision is `plansSoldInApp()` in `src/components/kassa-demo/billing-rules.ts`,
used by `src/app/cashier/settings.tsx` and `src/app/cashier/index.tsx`. The
`production` profile in `eas.json` sets `EXPO_PUBLIC_KASSA_SELLS_PLANS=0`, so
every store build is read-only. Do not remove that setting from a build that
goes to Google Play.

## Push notifications (low-stock alerts)

Owners get a phone notification when a product reaches its low-stock level.
The app registers the phone after an owner signs in and the API sends through
Expo's push service. Each store needs its own credentials, set up once:

**Android (Firebase)**

1. In the Firebase console, create a project and add an Android app with the
   package name `com.kassa.pos`. Download `google-services.json`.
2. Give the file to EAS as a secret file variable (it is git-ignored on purpose):

   ```sh
   eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment production --environment preview --environment development --visibility secret
   ```

   `app.config.js` picks it up at build time. A copy placed in this folder is
   used for local builds.
3. In Firebase, Project settings > Service accounts > Generate new private key.
   Run `eas credentials`, choose Android > production > Google Service Account >
   Manage your Google Service Account Key for Push Notifications (FCM V1), and
   upload that key. Do not commit it.

**iOS (Apple)**

Run the next `eas build --platform ios` and answer yes when EAS offers to set
up push notifications; it creates the Apple push key for you.

Builds without these still work; that phone simply receives no push
notifications. Push notifications cannot be tested on a simulator or in Expo Go.

## iOS simulator build

```sh
npx eas-cli build --profile simulator --platform ios
```

Produces a `.tar.gz` holding the `.app` for the iOS Simulator. It needs no
Apple sign-in. The Simulator only runs on a Mac; on Windows the file can be
uploaded to a browser-based simulator service instead. The camera (barcode
scanning, product photos) and push notifications do not work in a simulator.

## Checks

```bash
npx tsc --noEmit
npx eslint . --max-warnings 0
npm test
```

These run on every pull request.
