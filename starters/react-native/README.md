# React Native (Expo) starter

A minimal Expo and React Native app that signs in with LumoAuth through the system browser. It keeps tokens in secure storage and calls a protected API with the access token.

## What is included

- PKCE sign-in in the system browser with `expo-web-browser` and the `myapp://auth/callback` redirect URI.
- Token storage in the iOS Keychain or Android Keystore through `expo-secure-store`.
- Automatic session restoration on launch and token renewal with `LumoAuthSession`.
- A signed-in profile screen with a button that sends the access token to a protected API.
- Sign-out that revokes the refresh token and clears secure storage. Sign-out does not end the session of the person in the system browser. The next sign-in can therefore finish without a password.

## Before you start

1. Create a public OAuth application in your LumoAuth organization.
   - Open **Applications** in the portal and click **New application**.
   - Enter a name, and choose **Single-page or mobile app**.
   - Enter `myapp://auth/callback` as the **Redirect URI**, and click **Create application**.
2. Install Node.js and the native tools for an Expo development build: Android Studio (Android SDK) or Xcode for iOS.

Expo Go does not register custom URL schemes from `app.json`, so you need a development build to receive the `myapp://auth/callback` redirect.

## Configure environment variables

Copy `.env.example` to `.env` and fill in the values for your organization:

```bash
cp .env.example .env
```

| Variable | Description |
|---|---|
| `EXPO_PUBLIC_LUMOAUTH_DOMAIN` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `EXPO_PUBLIC_LUMOAUTH_ORG_ID` | Your organization slug, for example `acme-corp`. |
| `EXPO_PUBLIC_LUMOAUTH_CLIENT_ID` | The client ID of a public application with the redirect URI `myapp://auth/callback`. A mobile app uses PKCE and has no client secret. |
| `EXPO_PUBLIC_API_URL` | Optional. The URL of a protected API that verifies the access token. When unset, the app calls the UserInfo endpoint of LumoAuth. |

Expo reads variables with the `EXPO_PUBLIC_` prefix when it builds the app.

## Install and run

From the repository root:

```bash
cd starters/react-native && npm install && npx expo run:android
```

To run on iOS instead:

```bash
cd starters/react-native && npm install && npx expo run:ios
```

To run the TypeScript check without building a native binary:

```bash
cd starters/react-native && npm run typecheck
```

## Files

- `src/auth.ts` — Sets up `expo-crypto`, token storage on `expo-secure-store`, `LumoAuthSession`, `LumoAuth`, PKCE sign-in, sign-out, and `callApi()`.
- `src/App.tsx` — Renders the sign-in screen, the signed-in profile, a button that calls a protected API, and sign-out.
- `index.ts` — Registers `src/App.tsx` as the root component for Expo.
- `app.json` — Declares the Expo configuration and the `myapp` URL scheme for the redirect URI.
- `package.json` — Lists `@lumoauth/client`, the Expo packages for PKCE and secure storage, and the project scripts.
- `tsconfig.json` — Extends Expo's TypeScript configuration with strict checking.
