# Money rules

Rules every change that touches money must keep. If a change breaks one, it needs an explicit decision, not a code review nit.

## 1. Swap order

- Every app swap (Cambiar, Oro, Dolares, pay with Pesos, withdraw with Pesos) asks the backend quote first (`/api/swap/quote`). The backend tries providers in a strict order: Squid, then Uniswap (V4, then V3), then Mento. A later provider is used only when the earlier one has no price or fails. Providers are never compared against each other.
- The wallet's own Mento path (`src/bridgeramp/mentoRouter.ts`) is only a fallback for when the backend cannot be reached.
- batchCalls-only rule: when a quote carries `batchCalls`, that batch is the whole execution. Never mix it with `transaction`, `approveTransaction` or a Permit2 flow.
- Pay, withdraw and the Recargar conversion run their transactions one after the other. They refuse batchCalls quotes as `no_route` and never send `atomicBatch`. Only a path that really runs one atomic batch executor may send `atomicBatch`.
- On a wallet without code they take the Permit2 route (`details.permit2`, Uniswap two-pool): the plan is an exact approve of the amount sold to Permit2, then a Universal Router call with data `0x`. Right before sending, `fillPermit2Swap` checks the permit (Permit2 domain on Celo, spender the router, token and amount exactly the ones sold, body for this wallet with a minimum at or above the plan's), signs it, posts `buildTxRequest` as it came to `buildTxUrl`, and refuses an answer that is not the router, carries value or is not from this wallet. The plan never counts on more than the body's `minBuyAmount`.

## 2. Quote guards

- Every quote that will be signed goes through `fetchSwapQuoteForExecution` (`src/swap/useSwapQuote.ts`), which calls `guardSwapQuote` (`src/swap/quoteGuards.ts`).
- `assertSwapQuoteSafe` refuses the quote (`fail(...)`) when:
  - the provider is unknown, or the target or the spender is not one of its routers in `SWAP_PROVIDER_CONTRACTS` (`src/swap/swapContracts.ts`);
  - the sell or buy token does not match the request;
  - the quote is not for the user's own address (`userAddress`, `from`);
  - the fee is above `MAX_SWAP_FEE_PERCENTAGE` or goes anywhere but `SWAP_FEE_COLLECTOR`;
  - the fee comes as a separate call, except for Mento when that call is the first call of the same batch, is a transfer, and the fee collection is `separate_call`;
  - the decoded calldata for that provider sends the output or the fee anywhere else (for example the V3 recipient and fee recipient);
  - the sell amount is above what was requested (or its worst case), or it has no bound at all;
  - the transaction carries value when the sell token is not native, or misses its target or calldata;
  - a Permit2 approval lasts longer than `MAX_PERMIT2_APPROVE_SECONDS`, or its `buildTxUrl` is not our backend.
- `assertUniswapV4BuildTxSafe` checks the V4 build output.
- A quote used only to preview (for example "is there a route") must use the same guarded call as execution. Then a preview can never say yes when execution would refuse.
- Every approval is bounded by the sell amount the user confirmed.
- A guard failure (`isSwapQuoteGuardError`) is shown as "not available". It is never retried with a looser check.

## 2b. Price limit

No quote that loses more than the allowed limit is signed, in any flow (Cambiar, Oro, Dolares, pay and withdraw with Pesos, Recargar with Pesos). The limits live in one place, `SWAP_PRICE_LIMITS` (`src/swap/priceLimits.ts`), and `assertSwapQuoteSafe` checks them on every quote that will be signed (`checkPriceLoss` in `src/swap/quoteGuards.ts`).

| Limit                                                                                               | Value                 |
| --------------------------------------------------------------------------------------------------- | --------------------- |
| Price loss, any pair with Pesos or Oro (`maxImpactPercent`)                                         | 5%, on top of our fee |
| Price loss between two Dolares tokens (`maxDollarToDollarPercent`)                                  | 1%, on top of our fee |
| Slippage asked for and accepted (`maxSlippagePercent`)                                              | 1%                    |
| Slippage for each leg of the multi-coin Dolares swap (`maxMultiLegSlippagePercent`)                 | 1.5%                  |
| Rounding allowed over the slippage cap when checking, never when asking (`slippageRoundingPercent`) | 0.05 points           |

- How the loss is measured: when the app has a USD price for both tokens, the quoted amounts at those prices. Otherwise the quote's own price impact. Pesos are always checked by the quote's price impact, because the listed Pesos price is the oracle rate and not the pool price. Oro uses the gold feed price only when it is 15 minutes old or less.
- Slippage: the gap between the quoted amount and the least the route guarantees (`guaranteedBuyAmount`), or the most it may sell (`worstCaseSellAmount`), must stay within the slippage cap. One smallest unit of the token is treated as rounding, not slippage (`gapPercent`): on a 6-decimal token like Oro, a small amount's minimum would otherwise round past the cap. The remote swap config can ask for less slippage, never for more (`cappedSlippagePercentage`).
- Refuse when the check can't be done: an exact-in quote with no guaranteed amount, or a quote with neither both prices nor a price impact, fails as `price_unverifiable` and is not signed.
- A price refusal (`price_too_far`, `slippage_too_wide`, `price_unverifiable`, or the backend's `price_impact_too_high`, see `isPriceRefusal`) never falls to another path that lacks the same check. For Pesos it ends as "not available with Pesos right now" (`NoFairCopmPriceError`); the wallet's own Mento quote is not tried.
- A price refusal is not always about a large amount: a very small amount can be refused too. The screen says so neutrally ("Prueba con otro monto"). It suggests "Prueba con hasta X" only when the backend sends an estimate X of the most that can be swapped at a fair price and X is below the amount asked, rounded down. A new quote still decides.
- The review screen warns from a price impact of 4% (`priceImpactWarningThreshold`, default in `src/swap/slice.ts`, remote config can change it). The warning is not the limit: the limit above still refuses.

## 3. Signing and the PIN

- The wallet unlock lasts `UNLOCK_DURATION` (600 s, `src/web3/consts.ts`) for the whole app. The PIN is asked only when the wallet is locked.
- Ramp screens (Recargar, Retirar, Pagar) call `useRampUnlock` (`src/fiatExchanges/useRampUnlock.ts`) on entry. That happens before any signed read: quotes, sessions, limits, destinations.
- Every money saga a user starts is wrapped in `withPin` (`src/tucopramp/pinSaga.ts`), which uses `unlockWallet` (`src/tucopramp/unlock.ts`). A cancelled PIN stops the saga with nothing signed.
- Don't add anything that signs without the user's tap.
- No phrase, PIN, private key or signature in logs, Redux actions, analytics or Sentry.

## 4. Never fund twice

- Each payment or withdrawal has one swap record in the persisted `sentTransactionLog`, under a stable flow id:
  - pay: `bridgeramppay-copm-<paymentId>` (`src/bridgeramp/pay/saga.ts`);
  - withdraw: `withdrawSwapFlowId(withdrawalId, attemptId)` (`src/bridgeramp/saga.ts`).
- Resume (`resumePaymentSaga` / `resumeCopmFunding`, `finishWithdrawSaga` / `resumeWithdrawSaga`):
  - swap record present, no transfer: wait for that same swap (`waitOnly`), then send the transfer;
  - transfer hash present: only wait for it.
- A resume never sends a second swap or a second transfer for the same payment or withdrawal.
- Swap only what is missing: the required USDC minus the live USDC balance.
- Before funding, re-read the payment and check the deposit amount against what the user reviewed.
- If funding fails after a payment is created, cancel the payment (`tryCancel`) and drop the local record. Never fund it later on its own.
- Quotes made before a payment exists are read only.

## 5. Pay and withdraw with Pesos

- Rampa Externa takes USDC only. With Pesos, the app first swaps COPm into USDC in the user's own wallet, then sends the exact deposit amount.
- Shared helper: `src/swap/copmToExactUsdc.ts`.
  - `quoteCopmForExactUsdc`: COPm in for an exact USDC out.
  - `quoteCopmToUsdcExactIn`: exact COPm in.
  - `assertCopmSwapTransactions`: the transactions match the quote and the routers.
  - `usdcReceivedInReceipt`: the USDC that actually arrived.
- Pay: `fundUsdcFromCopm` in `src/bridgeramp/pay/saga.ts`.
- Withdraw: `quoteWithdrawRoute` / `buildWithdrawRouteCalls` in `src/bridgeramp/withdrawRoute.ts`.
- If no route prices the Pesos, the app says Pesos are not available right now. It names Dolares (and P2P TuCOP) only when those services are switched on. It never names a provider and never says "banking hours".
- P2P TuCOP stays COPm only.

### Loss on a swap's price (Cambiar and Oro)

- The tiers live in one place, `SWAP_LOSS_TIERS` in `src/swap/priceLimits.ts`, for Pesos and Oro pairs. Two dollar tokens keep `maxDollarToDollarPercent`.
- The cost is counted on the least the route guarantees, with the % and the money rounded up (`swapPriceCost` in `src/swap/quoteGuards.ts`). Pesos to the peso, Dolares to the cent. The review row shows it with our fee in it, on every priced single swap, Dolares pairs included. Paying with Dolares in Cambiar and Comprar Oro (the multi-coin swap) shows one row summed from every leg's cost (`combinePriceCosts`, weighted by each leg's dollars), and none when any leg cannot tell its cost. The figure the person sees decides only where the request sets `shownCostDecides`: the Cambiar preview (`useSwapQuote`), Oro (`useGoldQuote`), Oro's one retry after a send error (which keeps the accepted loss), and the Retirar and Pagar legs with Pesos. On those quotes, when the backend measured them, a row over 5% is signed only after the person accepts that loss (`SwapLossNeedsAcceptanceError` carries the offer, `lossOffer` reads it), and a row over 15% is refused. The backend's own 5% stop on its whole loss stays too. Only a quote the backend could not measure stops on the wallet's own figure without our fee (`limitPercent`). Recargar and the multi-coin legs set it too (below).
- Over 5% and up to 15% of whole loss measured by the backend against a named reference: the person may accept that loss on the review (`lossOffer`, `useLossAcceptance`). The notice, the checkbox and the sheet show the loss as a percent only, never money (user, 2026-12-28), with the same figure and rounding as the review row (`lossPercentText`), on the least the route guarantees: before the quote, the backend's whole loss after the route's full slippage; on the review, the cost row's own figure. So the person never accepts less than the row shows, and a shown loss over 15% is refused. Only then does the app send `acceptedImpactBps` with the figure the person accepted (the shown loss in bps, rounded up, at most 1500). It signs only a quote whose measured whole loss is at most the larger of that and 5%, never over 15%, and whose cost row is at most the accepted figure plus 0.1 (the row's rounding), never over 15%. The acceptance belongs to that amount and pair, is never saved, and a worse price asks again.
- `acceptedImpactBps` goes only to the VPS backend (`canSendAcceptedLoss`); a 400 for it is a plain refusal, never retried.
- Over 15% measured: refused with "No permitimos cambios con una pérdida tan grande." Over 5% with no measured whole loss (for example a Squid quote): refused, nothing to accept.
- No measurable price: nothing is signed. A closed market is never a reason by itself: the live quote decides. No day or hour rules of our own.
- The backend's `cost_bps` (against `cost_reference`) is display only: the backend never refuses on it. The row shows it as measured when the reference is a market price (not `squid` itself, not `none`), never under the wallet's own figure, and the higher of it and `total_loss_bps` when both come. Without a total the app stops on it over 5% with no offer (an accepted loss needs the backend's total), on the row where `shownCostDecides` is set, on the price alone elsewhere. Missing, the row keeps "Al menos X%".
- Retirar and Pagar with Pesos have the same acceptance step: over 5% (measured, up to 15%) the notice and the checkbox replace the refusal, and accepting asks the quote again with `acceptedLossBps` = `offer.totalBps` (`shownCostDecides` on those legs only). The review keeps the box ticked on that quote's figure; unticking leaves the review. The acceptance is per amount and in memory only (`src/bridgeramp/lossAcceptance.ts` for Retirar, the pay store for Pagar), so a resumed or reset flow asks again, and a worse price drops it and asks again. Recargar has no review, so a Pérdida over 5% is refused there.
- Multi-coin legs (the `useMultiSwapQuote` preview, `checkEveryLegQuote`, `saga7702`) and Recargar's Pesos leg set `shownCostDecides` too, so each stops on the loss it shows. They have no checkbox: a leg over 5% is refused (`SwapLossNeedsAcceptanceError` counts as a price refusal), so on measured quotes the multi-coin row, a dollar-weighted mean of the legs, never reads over 5%. A leg the backend could not measure still stops on `limitPercent` and shows "Al menos X%". The multi-coin preview asks at the signing slippage (`MULTI_SWAP_SLIPPAGE_PERCENTAGE`, capped at `maxMultiLegSlippagePercent`) and, with `shownCostDecides`, runs the same price checks as the signing quote even though it is quote-only, so a leg that passes the review is not refused for price after confirming unless the price moved.
- On those legs a price refusal says why, with the same texts as Cambiar (`rampPriceRefusal` in `src/bridgeramp/priceRefusal.ts`): too large now, loss too large, or no good price, plus another amount or a real "Prueba con hasta" amount. After such a refusal the wallet's own Mento quote is never tried. A backend with no price, or with every provider failing, still says Pesos are not available now.
- Every priced Pesos leg shows "Pérdida" (price, slippage to the guaranteed minimum and our fee, counted once; the same figure as the swap rows) before the person confirms: the Retirar review, the Pagar review with Pesos, and the Recargar "convert to Pesos" screen, as a percent only (no money line on the review). Only a quote that can tell it shows it; the wallet's own Mento quote has no market reference, so no row is shown and "Ver detalle" says it could not be measured, never a made-up 0. Recargar and every multi-coin Dolares leg also set `shownCostDecides`, so no review shows a Pérdida over 5% without the checkbox; Recargar has none, so over 5% it is refused (coordinator, 2026-12-27).

## 6. Service switches

- Each service can be turned off on its own in Statsig. A switch that is off stops new operations only.
- People can always take money out, sell gold, and see and finish what is in progress.

## 7. Migrations

- Any change to persisted state needs a new migration in `src/redux/migrations.ts`. In the same change:
  - bump `version` in `src/redux/store.ts`;
  - add `vNNNSchema` in `test/schemas.ts`;
  - add a test in `src/redux/migrations.test.ts`.
- The wallet lead assigns migration numbers, one at a time, so two branches never take the same number. Ask before you start.
- A migration must open every older wallet, including the store version, without losing a pending payment, withdrawal or order.
- A migration only adds or maps fields. It never drops data that a resume needs.

## 8. Amounts

- Pesos are shown with no decimals, Dolares with 2, with Colombian separators. Balances round down.
- What is signed or sent is never rounded for display. Amounts are processed as plain "1234.56" strings and in base units.
