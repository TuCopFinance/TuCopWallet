# Device check on ramp calls

Every P2P (`/p2p/*`) and Ramp Direct (`/direct/*`) call the app makes through
TuCOPWallet-Backend carries proof that it comes from the real TuCop app on a
real phone. A wallet signature alone does not say that: anyone can create a
wallet and sign with a script.

- Android: [Play Integrity](https://developer.android.com/google/play/integrity/overview), standard requests.
- iOS: [App Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity).

Phone number verification is not part of this and stays optional.

## Flow

```mermaid
sequenceDiagram
    participant App
    participant Store as Google / Apple
    participant Backend as TuCOPWallet-Backend
    participant Ramp as TuCOPRamp
    App->>Backend: POST /device/challenge
    Backend-->>App: challenge (single use, short lived)
    App->>Store: proof over hash(challenge, wallet, platform, device)
    Store-->>App: token / attestation
    App->>Backend: POST /device/session (proof + wallet signature)
    Backend->>Store: Android: verify the token
    Backend-->>App: device session (about an hour)
    App->>Backend: ramp call + wallet signature + device session
    Backend->>Ramp: only if the session is valid for that wallet
```

1. The first ramp call that needs a session opens one. Not at app start: the
   wallet has to sign, and that may need the PIN.
2. The session is kept in memory and used for every ramp call until it is about
   to expire. Creating an order asks for a recent one, so the phone is checked
   again at that moment.
3. If the backend refuses a session, the app opens another and sends the call
   once more. The refusal happens before the ramp sees anything, so an order is
   never created twice.
4. If no session can be had, the call goes out without one and the backend
   decides. The app never blocks on its own.

The limits and banks lists are the same for everybody and need no session.

## Contract

All paths are under the backend's `/api/tucopramp`.

### `POST /device/challenge`

No body. Answers `{ "required": false }` when the backend is not asking for the
check (the app then sends no session), or:

```json
{ "required": true, "challenge": "...", "expires_at": "2026-12-21T20:00:00.000Z" }
```

### Binding hash

What the phone asks Google or Apple to sign:

```text
SHA-256("TuCOPDevice:" + challenge + ":" + wallet + ":" + platform + ":" + device_id)
```

`wallet` in lowercase, `platform` is `android` or `ios`.

|             | Android                  | iOS                                                           |
| ----------- | ------------------------ | ------------------------------------------------------------- |
| `device_id` | `ANDROID_ID`             | App Attest key id (base64)                                    |
| Hash goes   | in `requestHash`, as hex | as `clientDataHash`, the raw 32 bytes                         |
| Proof       | `integrity_token`        | `attestation` the first time, `assertion` afterwards (base64) |

### `POST /device/session`

Signed by the wallet like any P2P call (`X-Wallet-*` headers), over the path
`/device/session`.

```json
{ "platform": "android", "challenge": "...", "device_id": "...", "integrity_token": "..." }
```

```json
{ "platform": "ios", "challenge": "...", "device_id": "...", "attestation": "..." }
```

Answers `{ "required": true, "session": "...", "expires_in": 3600, "fresh_for": 600 }`,
both in seconds. `device_key_unknown` (401) means the backend has no record of
that App Attest key: drop it, make a new one and attest it.

### Ramp calls

Add the header `X-TuCOP-Device-Session: <session>`. Codes starting with
`device_session_` (401) mean: open a new session and try once more. The other
new codes have copy under `tucopramp.errors` in `locales/`.

## Where it lives

| File                                                                                  | What it does                          |
| ------------------------------------------------------------------------------------- | ------------------------------------- |
| `src/deviceAttestation/session.ts`                                                    | Opens, keeps and renews the session   |
| `src/deviceAttestation/native.ts`                                                     | Gets the proof from the native module |
| `android/app/src/main/java/org/tucop/wallet/DeviceIntegrityModule.kt`                 | Play Integrity                        |
| `ios/TuCop/DeviceIntegrity.m`                                                         | App Attest                            |
| `src/tucopramp/client.ts`, `src/tucopramp/api.ts`, `src/bridgeramp/platformClient.ts` | Add the header to each call           |

A new client for a ramp route must send the header too: use `tucopRampFetch` or
`platformFetch`, or call `deviceSessionHeaders` as `uploadProof` does.

## Setup

### Google

1. Play Console, the TuCop app, **Protected with Play**, Play Integrity API: link
   a Google Cloud project.
2. In that Google Cloud project, enable the **Play Integrity API**.
3. In the same project, create a service account for the backend and hand its
   JSON key to whoever runs the backend, through a private channel. It never
   goes in this repo.
4. Put the project **number** (not its id) in
   `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` in `.env.mainnet`. It is not a secret.
   While it is empty, Android sends no proof.

### Apple

1. Apple Developer, Identifiers, App ID `org.tucop`: enable **App Attest**.
2. Regenerate the provisioning profiles for that App ID. Both entitlements files
   already ask for App Attest, so signing fails with an old profile.

## Testing

- **Simulators, emulators and sideloaded builds do not pass.** That is the point
  of the check. Use an internal testing track in Play Console and TestFlight.
- Android: Google has to recognise the build, so the version must have been
  uploaded to Play and installed from there.
- iOS: a build run from Xcode uses Apple's development environment, which the
  production backend does not accept.
- Unit tests: `yarn test src/deviceAttestation`.

## Release order

App versions from before this change send no session. Publish the new version on
both stores and let people update before the backend starts to require it.
