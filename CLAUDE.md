# TuCopWallet

React Native 0.77.3 crypto wallet on Celo network.

**Before any wallet task, read [docs/BUILD.md](docs/BUILD.md):** rules that win, app map, shared pieces to reuse, and which document wins when two disagree.

---

## Commands

```bash
yarn dev:android          # Run on Android
yarn dev:ios              # Run on iOS (may need direct Xcode build)
yarn build:ts             # TypeScript check - REQUIRED
yarn lint                 # ESLint - REQUIRED
yarn test                 # Unit tests
yarn knip --no-gitignore  # Dead code detection
```

---

## Architecture

- **React Native 0.77.3** + TypeScript
- **Redux Toolkit** + Redux Saga
- **React Navigation 7.x**
- **Viem** for blockchain (Celo network)
- **Jest** + Detox for testing

### Key Directories

```text
src/
├── components/      # Reusable UI
├── redux/           # State (slices, sagas, migrations v255)
├── navigator/       # Navigation config
├── web3/            # Blockchain, networkConfig.ts
├── tokens/          # Token management
├── send/            # Send money
├── tucopramp/       # TuCOP Ramp P2P (COPm <-> COP, operator payout)
├── bridgeramp/      # TuCOP Ramp powered by Bridge (Mento swap + Bridge)
├── earn/            # Yield/staking
├── swap/            # Token swapping
└── subsidies/       # ReFi Colombia UBI
```

---

## Critical Rules

### UI Display (IMPORTANTE)

| Code           | Show to User |
| -------------- | ------------ |
| COPm           | **Pesos**    |
| USDT/USDC/USDm | **Dólares**  |
| XAUt0          | **Oro**      |

### Code Standards

- NEVER use old `cXXX` symbols → use `XXXm`
- Use `Logger.ts`, not console.log
- Use i18n for user-facing strings
- Use `useAppSelector`/`useAppDispatch` for Redux
- NEVER `void promise` on Promise-returning SDK calls (fires unhandled rejection → fatal onerror in RN). Always `.catch()`. See `.claude/rules/observability.md`.
- Route real errors through `captureBusinessError` (feature+provider+action taxonomy), not raw `Sentry.captureException`. See `.claude/rules/observability.md`.

---

## Component Patterns

- Wrap screens in `SafeAreaView`
- Import colors/spacing from `src/styles/`
- Follow patterns in `src/components/`
- Feature flags via Statsig

---

## Common Gotchas

- Metro cache: `yarn start --reset-cache`
- iOS simulator: Clean build folder, restart simulator
- Redux persistence: Increment migration version when changing state
- Check `patches/` for RN version workarounds

---

## Version Info

- **App**: 1.118.13 (build: 263 / versionCode 1021081782)
- **Network**: Celo mainnet only
- **Node**: 24.18.1 (Krypton LTS); 22.x also supported per `engines`

---

## Extended Documentation

@.claude/rules/tokens.md - Token ecosystem & addresses
@.claude/rules/ios-build.md - iOS schemes & troubleshooting
@.claude/rules/android-build.md - Android config & SoLoader fix
@.claude/rules/railway.md - Backend sibling services (phone verification, twilio)
@.claude/rules/ci-cd.md - CI checks & Knip
@.claude/rules/observability.md - Sentry + PostHog + Statsig stack, captureBusinessError taxonomy, PII scrub, auto-attached contexts (connectivity/app_state/feature_gates)
@.claude/rules/design-system.md - Screen wrapper, typography scale, spacing tokens, color tokens, shared primitives (Screen/Row/Card/TopBarIcon/InLineNotification), banned patterns
