# Service rules

How features are switched on and off, and what a screen shows when something is unavailable.

## Gates

All gates live in `StatsigFeatureGates` (`src/statsig/types.ts`) and are read with `getFeatureGate` (`src/statsig/index.ts`).

- A gate is **off** until Statsig has loaded, unless the code lists it as on by default. Today these default to on: `allow_hooks_preview`, `show_onboarding_phone_verification`, and the gates in `ON_BY_DEFAULT_GATES` (`src/statsig/serviceGates.ts`): `show_swap`, `show_gold`, `show_dollar_funds`, `show_subsidy`, `show_wallet_connect`.
- A gate split out of another one follows it until Statsig has a value of its own (`GATE_FALLBACKS`). Today `show_breb_payments` follows `show_usdcramp_offramp`.
- Phone verification is hidden by `isPhoneVerificationEnabled` (`src/verify/phoneVerificationEnabled.ts`), which reads the build's `ONBOARDING_FEATURES_ENABLED`, not Statsig. Production builds leave `PhoneVerification` out, so the default-on gate does not show it.
- Every build uses the Statsig `production` tier (`STATSIG_ENV`, `src/config.ts`). To try a service before everyone gets it, target test wallets by address (Statsig's `userID` is the wallet address). Don't add a second tier.
- A new gate gets a comment that says what it shows and its default.
- Store builds only react to gates their own code reads. Check the release branch before you assume a gate is safe to turn on.

### Money services

| Gate                                                               | Shows                                                                      |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `show_tucopramp_onramp` / `show_tucopramp_offramp`                 | P2P TuCOP in Recargar / Retirar                                            |
| `show_tucopramp_offramp_breb_key`                                  | Payout to a Bre-B key in P2P TuCOP sell                                    |
| `show_bridgeramp_onramp` / `show_bridgeramp_offramp`               | Rampa Externa in Recargar / Retirar                                        |
| `show_usdcramp_offramp`                                            | Pagar (Retirar > "A otra persona") and selling Dolares                     |
| `show_usdcramp_onramp`                                             | Receiving Dolares in Recargar                                              |
| `show_swap`, `show_gold`, `show_dollar_funds`, `show_neeru_vaults` | Cambiar, Oro, Dolares funds, Neeru plazos                                  |
| `show_subsidy`, `show_wallet_connect`, `show_breb_payments`        | Subsidy, connected apps, Bre-B payments                                    |
| `sponsored_network_fee`                                            | TuCOP pays the network fee. Stays off until the backend relay is reviewed. |

Limits and configs come from dynamic configs such as `ramp_usdc_limits`, `swap_config` and `app_config`. A constant in code is only a fallback.

## When something is not available

- Close an option only when the real quote or call fails. Never close it by the day of the week or the hour.
- Say what is not available and give a next step: retry, another option the person can use, or where to get what is missing.
- Offer another currency or service only when its gate is on and the person has the balance for it.
- A switched-off service hides its entry points. People can still see and finish what is in progress, take money out, and sell Oro.
- Every gated deep link goes through `redirectGatedRampDeepLink` (`src/fiatExchanges/rampEntry.ts`). When the gate is off, the link lands on the nearest open screen, never on a dead end.
- Texts never mention a service that is off.
