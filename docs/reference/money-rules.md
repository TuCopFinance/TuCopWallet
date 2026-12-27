# Money rules

Rules every change that touches money must keep. If a change breaks one, it needs an explicit decision, not a code review nit.

## 1. Swap order

- Every app swap (Cambiar, Oro, Dolares, pay with Pesos, withdraw with Pesos) asks the backend quote first (`/api/swap/quote`). The backend tries providers in a strict order: Squid, then Uniswap (V4, then V3), then Mento. A later provider is used only when the earlier one has no price or fails. Providers are never compared against each other.
- The wallet's own Mento path (`src/bridgeramp/mentoRouter.ts`) is only a fallback for when the backend cannot be reached.
- batchCalls-only rule: when a quote carries `batchCalls`, that batch is the whole execution. Never mix it with `transaction`, `approveTransaction` or a Permit2 flow.
- Pay and withdraw run their transactions one after the other. They refuse Permit2 and batchCalls quotes as `no_route`, and they never send `atomicBatch`. Only a path that really runs one atomic batch executor may send `atomicBatch`.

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
