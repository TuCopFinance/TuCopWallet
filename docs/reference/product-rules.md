# Product rules

Decisions the product owner has made about TuCop Wallet. They win over every other document in `docs/`. When a newer decision replaces an older one, only the newer one is listed here.

## Money on screen

- Say **Pesos** (COPm), **Dolares** (USDT, USDC, USDm) and **Oro** (XAUt0). Never "dinero digital", "Pesos digitales", token tickers as the main label, or the old `cXXX` names.
- Pesos have no decimals and Dolares have 2, both with Colombian separators on every phone: `COP$948.500`, `US$85,20`. Never a bare `$`.
- Each token keeps its own logo wherever it appears (USDC, USDT, USDm, Pesos, Oro, investments).
- Every fee comes from the real quote or API. No fixed fee amounts in texts.
- A missing price shows `--`, never an invented value.
- Wallet addresses are always shown in full, on one line.

## Texts

- State only what the app knows. Hours, days, delivery times and limits come from the API or the backend, or the text leaves them out.
- When a quote in Pesos fails, say Pesos are not available right now. Offer Dolares only if the person has a Dolares balance.
- Secondary details (times, limits, fees) go small or behind "more info". Use the existing patterns in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md); don't invent a new one.
- Keep texts short so they fit on a 320 pt wide screen.
- Use "Comision de red" for the network fee.

## Services

- The two bank services are **P2P TuCOP** and **Rampa Externa**. App screens never name the companies or routes behind them. This also applies to swap providers.
- P2P TuCOP works in Pesos only.
- Rampa Externa settles in USDC. People may pay or withdraw with Pesos: the app swaps Pesos to USDC in their own wallet first.
- Paying another person's Bre-B key lives in Retirar, "A otra persona".
- Every swap follows the backend order: Squid first, then Uniswap, then Mento. See [money-rules.md](money-rules.md).
- Client levels belong to the client, not the phone. Restoring a wallet with its phrase keeps the level.
- Each service can be switched off on its own. A switched-off service stops new operations only. What is in progress can always finish.
- TuCOP Ramp is an external service. The wallet adapts to its API, rules and timeline.
- Every service asks a new client for an email, with no skip. P2P TuCOP decides by what the ramp has (`/p2p/users/me`), never by data saved on the phone: an email the ramp has comes filled in to confirm or change, otherwise the field is empty. The email is always sent on P2P buy and sell orders.
- A new client always gives an email, in every service. In Rampa Externa the email is checked with a 6-digit code before the account is created, and the account is created only with that checked email: the app cannot change it later. A person who already has an account is never asked for the email or a code.

## Screens

- Flows are short, one question per screen, with no long scrolling.
- The audience is mostly not crypto users.
- Structure: Inicio shows the total, Recargar / Retirar / Enviar / Recibir, the balance tiles, an Alianzas row and the last movements. The tabs are Inicio, Cambiar, Invertir and Movimientos.
- Recargar and Retirar are for banks. Enviar and Recibir are for other wallets and exchanges.
- Subsidies and donations live in Alianzas, which has no partner logo.
- Keep the TuCop style and brand. Don't remove existing pieces unless the owner asks.
- Think about the whole app: one alignment and one set of patterns everywhere, never a fix for one screen only.
- Phone verification and send to phone stay hidden.
- Saved address names stay on the phone.

## Not decided yet

- Whether the no-provider-names rule also applies to the investment screens.
- Whether the app writes the brand as "TuCop" or "TuCOP".
