# How to build TuCop Wallet

Read this page before every task, whether you are a person or an agent. It is short on purpose. It tells you which rules win, where each part of the app lives, and which shared pieces to reuse instead of writing them again.

## 1. Rules that win over everything

1. Screens say **Pesos** (COPm), **Dolares** (USDT, USDC, USDm) and **Oro** (XAUt0). Never "dinero digital", "Pesos digitales", the old `cXXX` names or a bare ticker as the main label.
2. The two bank services are called **P2P TuCOP** and **Rampa Externa**. App screens never name providers, swap routes or partner companies.
3. Recargar and Retirar mean a bank. Enviar and Recibir mean another wallet or an exchange. Paying someone's Bre-B key lives in Retirar > "A otra persona".
4. UI work changes look and navigation only. Quotes, signing, limits, orders, identity checks, PIN gates and resuming a pending order stay as they are. If a screen can't take a design without touching that logic, stop and ask the wallet lead.
5. Every money action asks for the PIN when the wallet is locked (`useRampUnlock`, `withPin`). Never remove security or backup screens.
6. Never fund twice. A resumed payment or withdrawal continues from its saved step and never starts a second swap or send.
7. The quote decides. Show what the quote returns (amounts, fees, availability). Don't invent schedules, hours or limits in the app.
8. Hidden features stay hidden: phone verification, send to phone, and the sponsored network fee. Their code stays.
9. All work goes to the `Development` branch through a pull request, from the TuCop Finance account. Never `main`. No builds or version changes unless the owner asks for them.
10. An existing wallet must open the new version with its data, pending orders and settings intact.

## 2. Which document wins

When two documents disagree, the one higher in this list wins:

1. [reference/product-rules.md](reference/product-rules.md): product decisions (wording, services, what is in scope).
2. [reference/DESIGN_SYSTEM.md](reference/DESIGN_SYSTEM.md): the only source for how a screen looks.
3. [reference/money-rules.md](reference/money-rules.md): swaps, quotes, signing, PIN, migrations, resume rules.
4. [reference/service-rules.md](reference/service-rules.md): feature gates, availability and what to show when a service is off.
5. [guides/pr-checklist.md](guides/pr-checklist.md): what every PR needs before it merges.
6. Everything else in `docs/`, ADRs and module READMEs.

Replaced: every older redesign note (now merged into DESIGN_SYSTEM.md), and the parts of [guides/navigation-flows.md](guides/navigation-flows.md) that describe the Billetera tab. The app map below wins.

## 3. App map

Tabs (`src/navigator/TabNavigator.tsx`): **Inicio** (`TabHome`), **Cambiar** (`TabSwap`, no back button), **Invertir** (`TabInvest`), **Movimientos** (`TabActivity`). The old Billetera tab is gone, and its route redirects to Mi dinero. **Ajustes** opens from the gear (`SettingsMenu`). **Alianzas** opens from a row on Inicio.

| Flow                                | Starts from                                     | Folder                                                                                   | Notes                                                                |
| ----------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Inicio, Mi dinero, En curso         | tab                                             | `src/home`                                                                               | `BalanceBlock`, `MoneyTile`, `useMoneyBuckets`, `useInProgressItems` |
| Alianzas (subsidy, donation)        | Inicio row                                      | `src/alianzas`, `src/subsidies`, `src/donation`                                          | no partner logo                                                      |
| Recargar                            | Inicio                                          | `src/fiatExchanges` (`OnrampChooser`)                                                    | `navigateToDeposit()`                                                |
| Retirar ("A mi" / "A otra persona") | Inicio                                          | `src/fiatExchanges` (`WithdrawRecipient`, `WithdrawChooser`)                             | `navigateToWithdraw()`                                               |
| Pagar a una llave Bre-B             | Retirar > A otra persona, En curso, Mis ordenes | `src/bridgeramp/pay`                                                                     | pay with Pesos or Dolares                                            |
| Rampa Externa buy and sell          | Recargar, Retirar                               | `src/bridgeramp`                                                                         | shared registration form in `src/bridgeramp/party`                   |
| P2P TuCOP buy and sell              | Recargar, Retirar                               | `src/tucopramp`                                                                          | Pesos only                                                           |
| Mis ordenes                         | Movimientos                                     | `src/tucopramp/TuCOPRampOrdersScreen.tsx`                                                | asks for the PIN inside the screen                                   |
| Enviar                              | Inicio                                          | `src/send`                                                                               | wallets and exchanges only                                           |
| Recibir                             | Inicio, scanner                                 | `src/qrcode`                                                                             |                                                                      |
| Cambiar                             | tab                                             | `src/swap`                                                                               |                                                                      |
| Oro                                 | Invertir                                        | `src/gold`                                                                               |                                                                      |
| Inversiones and plazos              | Invertir                                        | `src/earn`, `src/invest`                                                                 | Allbridge pools and Neeru only                                       |
| Ajustes, perfil, Tu nivel           | gear                                            | `src/navigator/SettingsMenu.tsx`, `src/account`, `src/fiatExchanges/RampLevelScreen.tsx` |                                                                      |
| Welcome, backup, PIN, restore       | first run                                       | `src/onboarding`, `src/backup`, `src/pincode`, `src/import`                              |                                                                      |
| Connected apps                      | Ajustes, QR                                     | `src/walletConnect`                                                                      |                                                                      |

Deep links are listed in [reference/deeplinks.md](reference/deeplinks.md). Every gated ramp screen goes through `redirectGatedRampDeepLink` in `src/fiatExchanges/rampEntry.ts`.

## 4. Shared pieces: reuse them

Layout and screens (`src/components` unless noted):

- `Screen`: screen wrapper with safe area and the 16 margin (`src/styles/layout.ts`).
- `CustomHeader` (`src/components/header`) with `BackButton`. `StepProgress` is the only way to show "Paso X de Y".
- `StickyCtaBottom` for the main button. `StateCard` (with `compact` under 740 pt) for success, error, empty and status screens.
- `BalanceBlock`, `MoneyTile`, `SectionTitle`, `AlianzasRow`.
- Rows: `ChooserRow` (`src/fiatExchanges/ChooserRow.tsx`) for "which way do I go" screens. `OptionRow` for lists of same-kind items. Token rows for picking a currency. Don't use the duplicate in `src/earn/components`.
- Amount entry: `TokenEnterAmount` and `NumberKeypad` (`compact` prop, `SMALL_SCREEN_HEIGHT`). Keep the button in a fixed footer, the way Pagar's amount step does.
- Extra information: `LabelWithInfo` with `InfoBottomSheet`, or `Expandable`. Don't build a new tooltip.
- Notices: `InLineNotification` inside a flow, `SmartTopAlert` and `Toast` for passing messages, `BottomSheet` for sheets.
- Colors, fonts and spacing come from `src/styles` only. ESLint fails on a hex color or a raw `fontSize` outside `src/styles`, `src/icons` and `src/images`; the few files still on `STYLE_TOKEN_ALLOWLIST` in `.eslintrc.js` only come off it.

Money and services:

- Amounts: `useMoneyFormat` (`src/home/useMoneyFormat.ts`). Don't write a new peso formatter. Two older `formatCop` helpers still exist (`src/bridgeramp/display.ts`, `src/tucopramp/format.ts`) and are being merged.
- Totals: `useMoneyBuckets`.
- PIN: `useRampUnlock` (screens) and `withPin` (`src/tucopramp/pinSaga.ts`, sagas).
- Quotes: `guardSwapQuote` (`src/swap/quoteGuards.ts`). Paying or withdrawing with Pesos: `quoteCopmForExactUsdc` and `quoteCopmToUsdcExactIn` (`src/swap/copmToExactUsdc.ts`).
- Gates: `getFeatureGate` (`src/statsig`). The gate list is in [reference/service-rules.md](reference/service-rules.md).
- Entry to the ramps: `navigateToDeposit`, `navigateToWithdraw`, `isRampDirectionEnabled` (`src/fiatExchanges/rampEntry.ts`).
- Logging: `Logger` and `captureBusinessError`. Never `console.log`.

## 5. To do X, start here

- **New screen:** add it to `Screens` (`src/navigator/Screens.tsx`), `StackParamList` (`types.tsx`) and `Navigator.tsx`. Build it with `Screen`, `CustomHeader`, `StickyCtaBottom` and the design system. Check it fits at 402, 360 and 320 pt wide without long scrolling.
- **New step in a flow:** use `StepProgress` with one total for the whole flow.
- **Show an amount:** `useMoneyFormat`, with the currency word (Pesos, Dolares, Oro).
- **New money action:** PIN on entry, quote through the backend chain, guard the quote, one signature, and a saved step for resuming. Read [reference/money-rules.md](reference/money-rules.md) first.
- **New gate:** add it to `StatsigFeatureGates` with a comment saying what it shows and its default. It is off unless the code says otherwise.
- **New text:** add the key to both `locales/base/translation.json` (English) and `locales/es-419/translation.json`. The app does not load `locales/en-US`. Check it against the words in section 0 of [reference/DESIGN_SYSTEM.md](reference/DESIGN_SYSTEM.md). The banned words live in one list, `src/i18n/bannedTerms.json`, and `src/i18n/bannedTerms.test.ts` fails on any text that uses one, a bare `$` or a ticker as the label.
- **Persisted state:** ask the wallet lead for the next migration number before you change a persisted slice.
- **New deep link:** add it to `handleDeepLink` and to [reference/deeplinks.md](reference/deeplinks.md).

## 6. Before you open a PR

Follow [guides/pr-checklist.md](guides/pr-checklist.md). In short, it needs a TuCop Finance author, `Development` as base, green `yarn build:ts`, `yarn lint` and `yarn test`, a test for the new behavior, and GO from the Tester and the Auditor on the exact head.
