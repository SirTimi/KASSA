# KASSA mobile app

The Expo (React Native) app for cashiers and owners. It talks to the KASSA API and keeps an offline queue of cash sales on the phone.

- Android package and iOS bundle ID: `com.kassa.app`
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

The first Android build creates the signing key for `com.kassa.app` and stores it in the Expo account. Every later Play Store update must be signed with that same key.

Version numbers for store builds are kept by EAS and go up by one on each production build.

## Checks

```bash
npx tsc --noEmit
npx eslint . --max-warnings 0
npm test
```

These run on every pull request.
