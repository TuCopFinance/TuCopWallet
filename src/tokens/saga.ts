import BigNumber from 'bignumber.js'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { AppEvents } from 'src/analytics/Events'
import { DOLLAR_MIN_AMOUNT_ACCOUNT_FUNDED } from 'src/config'
import { ALLOWED_TOKEN_IDS } from 'src/tokens/constants'
import {
  importedTokensSelector,
  lastKnownTokenBalancesSelector,
  networksIconSelector,
  tokensByIdSelector,
} from 'src/tokens/selectors'
import {
  StoredTokenBalance,
  StoredTokenBalances,
  TokenBalance,
  fetchTokenBalancesFailure,
  setNativeCeloBalance,
  setNativeCeloPriceUsd,
  setTokenBalances,
} from 'src/tokens/slice'
import { getSupportedNetworkIdsForTokenBalances } from 'src/tokens/utils'
import { Network, NetworkId } from 'src/transactions/types'
import { captureBusinessError } from 'src/sentry/captureBusinessError'
import { classifyHttpError } from 'src/sentry/classifyHttpError'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'
import { sleep } from 'src/utils/sleep'
import { fetchWithTimeout } from 'src/utils/fetchWithTimeout'
import { publicClient } from 'src/viem'
import networkConfig, { networkIdToNetwork, resolveTokensInfoUrl } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { call, put, race, select, spawn, take } from 'typed-redux-saga'
import { Address, erc20Abi, getContract } from 'viem'

const TAG = 'tokens/saga'

export interface FetchedTokenBalance {
  tokenId: string
  tokenAddress?: string
  balance: string
}

export async function fetchTokenBalancesForAddress(
  address: string
): Promise<FetchedTokenBalance[]> {
  const networkIds = getSupportedNetworkIdsForTokenBalances()

  const url = new URL(networkConfig.getWalletBalancesUrl)
  url.searchParams.set('address', address)
  url.searchParams.set('networkIds', networkIds.join(','))

  const response = await fetchWithTimeout(url.toString())

  if (!response.ok) {
    throw new Error(`Failed to fetch token balances: ${response.status} ${response.statusText}`)
  }

  const userBalances = await response.json()
  return userBalances
}

export async function fetchTokenBalancesForAddressByTokenId(address: string) {
  const fetchedTokenBalances: FetchedTokenBalance[] = await fetchTokenBalancesForAddress(address)
  const fetchedBalancesByTokenId: Record<string, FetchedTokenBalance> = {}
  fetchedTokenBalances.forEach((token) => {
    fetchedBalancesByTokenId[token.tokenId] = token
  })
  return fetchedBalancesByTokenId
}

// The balances endpoint does not index XAUt0, so without this the stored
// gold balance stays 0 and Send cannot pick it (Home reads it on-chain).
// The gold read must not hold up the whole balance refresh on a slow RPC.
export const XAUT0_READ_TIMEOUT_MS = 5000

export async function fetchErc20BalanceOnCelo(tokenAddress: Address, owner: Address) {
  const raw = await publicClient[Network.Celo].readContract({
    address: tokenAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [owner],
  })
  return raw.toString()
}

export interface TokensInfoResult {
  filtered: StoredTokenBalances
  // CELO is intentionally excluded from ALLOWED_TOKEN_IDS so it stays out of
  // the portfolio, but its priceUsd IS needed by the fee-display layer to
  // convert CELO gas amounts into the display currency (COP). Extracted from
  // the raw backend response before the filter drops it.
  celoPriceUsd: string | undefined
}

export async function getTokensInfo(supportedNetworks: NetworkId[]): Promise<TokensInfoResult> {
  // resolveTokensInfoUrl reads Statsig at call time so the source can be
  // flipped between the legacy Valora cloud function and the TuCop backend
  // replacement without a wallet release. Gate default OFF keeps Valora as
  // the source until backend soak completes.
  const response = await fetchWithTimeout(
    `${resolveTokensInfoUrl()}?networkIds=${supportedNetworks.join(',')}`
  )
  if (!response.ok) {
    Logger.error(TAG, `Failure response fetching token info: ${response}`)
    throw new Error(
      `Failure response fetching token info. ${response.status}  ${response.statusText}`
    )
  }
  const rawTokens = await response.json()

  // Grab CELO priceUsd BEFORE the ALLOWED_TOKEN_IDS filter drops the entry.
  // Backend keys CELO by its ERC-20 address (`celo-mainnet:0x471ece...`) while
  // the wallet's internal celoTokenId is `celo-mainnet:native` (a synthetic
  // identifier). Look up under the address form the backend actually uses,
  // falling back to the legacy synthetic key so older feeds still resolve.
  // Without this fallback the price never dispatched -> nativeCeloPriceUsd
  // stayed null -> the fee bottom sheet on the swap / earn screens rendered
  // "≈ - (0.052 CELO)" and the "Tarifas" row lost its COP equivalent.
  const celoAddressKey = `${NetworkId['celo-mainnet']}:${networkConfig.celoTokenAddress.toLowerCase()}`
  const rawCelo = rawTokens[celoAddressKey] ?? rawTokens[networkConfig.celoTokenId]
  const celoPriceUsdRaw = rawCelo?.priceUsd
  const celoPriceUsdNum = celoPriceUsdRaw == null ? NaN : Number(celoPriceUsdRaw)
  const celoPriceUsd =
    Number.isFinite(celoPriceUsdNum) && celoPriceUsdNum > 0 ? String(celoPriceUsdRaw) : undefined

  const filtered = Object.keys(rawTokens)
    .filter((tokenId) => ALLOWED_TOKEN_IDS.has(tokenId))
    .reduce((acc, tokenId) => {
      acc[tokenId] = rawTokens[tokenId]
      return acc
    }, {} as StoredTokenBalances)

  // Dollar stablecoin priceUsd override: the upstream Valora backend at
  // api.mainnet.valora.xyz has been intermittently returning priceUsd as
  // null (or "NaN") for all Celo stablecoins including USDT, USDC, USDm/cUSD,
  // USAT. When that happens the wallet displays "Precio no disponible" and
  // hides every dollar balance from the balance card + wallet list, so users
  // with real on-chain funds see nothing (Oppo Reno 14F + iPhone user reports
  // 2026-08-14 on 1.118.11).
  //
  // Every listed token here is 1:1 USD by design so a hardcoded fallback of
  // 1.0 is safe (max drift <0.2% for USDT / USDC, Mento stables track by
  // design). Only fires when the upstream price is missing or non-finite so
  // a real market rate always wins.
  //
  // COPm/cCOP is NOT in this list because it's pegged to Colombian peso,
  // not USD. Its "Pesos" display comes from the balance directly, so a null
  // priceUsd doesn't hide the card the same way.
  //
  // TODO: remove this block once the upstream backend publishes real prices.
  const dollarPegTokenIds = [
    networkConfig.usatTokenId,
    networkConfig.usdtTokenId,
    networkConfig.usdcTokenId,
    networkConfig.usdmTokenId,
  ].filter(Boolean) as string[]
  for (const tokenId of dollarPegTokenIds) {
    const token = filtered[tokenId]
    if (!token) continue
    // null/undefined + "NaN" both need the override. Number(null) is 0
    // (finite) so a plain isFinite check would miss the common case where
    // the upstream returned a JSON null.
    const priceUsdNum = token.priceUsd == null ? NaN : Number(token.priceUsd)
    if (!Number.isFinite(priceUsdNum) || priceUsdNum <= 0) {
      // MUST set priceFetchedAt alongside priceUsd. Without it the
      // downstream tokensByIdSelector treats the price as stale (its
      // check is `(priceFetchedAt ?? 0) < Date.now() - TTL`) and nulls
      // it out again, defeating the fallback and rendering "Precio no
      // disponible" on Swap / Send / TokenDetails screens even though
      // we intentionally forced priceUsd = 1. The Valora upstream never
      // ships priceFetchedAt on these entries so we synthesize it.
      filtered[tokenId] = { ...token, priceUsd: '1', priceFetchedAt: Date.now() }
    }
  }

  return { filtered, celoPriceUsd }
}

export function* fetchTokenBalancesSaga() {
  try {
    const address: string | null = yield* select(walletAddressSelector)
    if (!address) {
      Logger.debug(TAG, 'Skipping fetching tokens since no address was found')
      return
    }

    const supportedNetworks = getSupportedNetworkIdsForTokenBalances()
    const importedTokens = yield* select(importedTokensSelector, supportedNetworks)
    const networkIconByNetworkId = yield* select(networksIconSelector)

    const { filtered: supportedTokens, celoPriceUsd } = yield* call(
      getTokensInfo,
      supportedNetworks
    )
    const fetchedBalancesByTokenId = yield* call(fetchTokenBalancesForAddressByTokenId, address)

    for (const token of Object.values(supportedTokens) as StoredTokenBalance[]) {
      const tokenBalance = fetchedBalancesByTokenId[token.tokenId]
      if (!tokenBalance) {
        token.balance = '0'
      } else {
        token.balance = new BigNumber(tokenBalance.balance)
          .dividedBy(new BigNumber(10).pow(token.decimals))
          .toFixed()
      }
    }

    const xaut0Token = supportedTokens[networkConfig.xaut0TokenId] as StoredTokenBalance | undefined
    if (xaut0Token?.address && !fetchedBalancesByTokenId[networkConfig.xaut0TokenId]) {
      try {
        const { rawGold } = yield* race({
          rawGold: call(fetchErc20BalanceOnCelo, xaut0Token.address as Address, address as Address),
          timeout: call(sleep, XAUT0_READ_TIMEOUT_MS),
        })
        if (rawGold === undefined) {
          Logger.warn(TAG, 'XAUt0 on-chain balance read timed out')
        } else {
          xaut0Token.balance = new BigNumber(rawGold)
            .dividedBy(new BigNumber(10).pow(xaut0Token.decimals))
            .toFixed()
        }
      } catch (goldErr) {
        Logger.warn(TAG, 'failed to fetch XAUt0 balance on-chain', ensureError(goldErr).message)
      }
    }

    /* We are including the fetchedBalancesByTokenId since some balances might be already fetched
     * so we avoid fetching them again.
     * This could happen if the data source includes more tokens than we support (e.g. Blockscout).
     */
    const importedTokensWithBalance = yield* call(
      fetchImportedTokenBalances,
      address as Address,
      importedTokens,
      fetchedBalancesByTokenId
    )

    for (const tokenId of Object.keys(importedTokensWithBalance)) {
      const token = importedTokensWithBalance[tokenId]
      if (token) {
        token.networkIconUrl = networkIconByNetworkId[token.networkId]
      }
    }

    yield* put(
      setTokenBalances({
        ...importedTokensWithBalance,
        ...supportedTokens,
      })
    )

    if (celoPriceUsd) {
      yield* put(setNativeCeloPriceUsd(celoPriceUsd))
    }

    // Fetch native CELO balance so feeCurrenciesByNetworkIdSelector can
    // synthesize a CELO entry in the fee-currency list. CELO is deliberately
    // excluded from ALLOWED_TOKEN_IDS (kept out of tokenBalances) so it stays
    // invisible in the portfolio, but the fee-currency cascade still needs it
    // as the first-choice payer. A getBalance() failure must not block the
    // regular token-balance flow, so it's wrapped in its own try/catch and
    // logged silently.
    if (supportedNetworks.includes(NetworkId['celo-mainnet'])) {
      try {
        const celoNativeBalance = yield* call(() =>
          publicClient[Network.Celo].getBalance({ address: address as Address })
        )
        yield* put(setNativeCeloBalance(celoNativeBalance.toString()))
      } catch (nativeErr) {
        Logger.warn(TAG, 'failed to fetch native CELO balance', ensureError(nativeErr).message)
      }
    }

    AppAnalytics.track(AppEvents.fetch_balance, {})
  } catch (err) {
    const error = ensureError(err)
    yield* put(fetchTokenBalancesFailure())
    Logger.error(TAG, 'error fetching user balances', error.message)
    captureBusinessError(error, {
      feature: 'home',
      provider: 'internal',
      action: 'fetch_token_balances',
      errorCode: classifyHttpError(error),
    })
    AppAnalytics.track(AppEvents.fetch_balance_error, {
      error: error.message,
    })
  }
}

export function tokenAmountInSmallestUnit(amount: BigNumber, decimals: number): string {
  const decimalFactor = new BigNumber(10).pow(decimals)
  return amount.multipliedBy(decimalFactor).toFixed(0)
}

export function* getTokenInfo(tokenId: string) {
  const networkIds = Object.values(networkConfig.networkToNetworkId)
  const tokens = yield* select((state) =>
    tokensByIdSelector(state, { networkIds, includePositionTokens: true })
  )
  return tokens[tokenId]
}

export function* watchAccountFundedOrLiquidated() {
  let prevTokenBalance
  let prevNetworkIds: Set<NetworkId> = new Set()
  while (true) {
    // we reset the usd value of all token balances to 0 if the exchange rate is
    // stale, so it is okay to use stale token prices to monitor the account
    // funded / liquidated status in this case
    const supportedNetworkIds = getSupportedNetworkIdsForTokenBalances()
    const supportedNetworkIdsSet = new Set(supportedNetworkIds)
    const tokenBalance: ReturnType<typeof lastKnownTokenBalancesSelector> = yield* select(
      lastKnownTokenBalancesSelector,
      supportedNetworkIds
    )

    if (tokenBalance !== null && tokenBalance !== prevTokenBalance) {
      // prevTokenBalance is undefined for the base case
      // tokenBalance is null when not yet loaded / refetching / failed to fetch
      if (prevTokenBalance) {
        const isAccountFundedBefore = prevTokenBalance?.gt(DOLLAR_MIN_AMOUNT_ACCOUNT_FUNDED)
        const isAccountFundedAfter = tokenBalance?.gt(DOLLAR_MIN_AMOUNT_ACCOUNT_FUNDED)

        if (
          isAccountFundedBefore &&
          !isAccountFundedAfter &&
          // check network ID consistency to avoid false positive for liquidated event
          // if supportedNetworkIds is missing a network ID that is in prevNetworkIds,
          // tokens from that network are missing from tokenBalance but may not have been liquidated
          [...prevNetworkIds].every((value) => supportedNetworkIdsSet.has(value))
        ) {
          AppAnalytics.track(AppEvents.account_liquidated)
        } else if (
          !isAccountFundedBefore &&
          isAccountFundedAfter &&
          // check network ID consistency to avoid false positive for liquidated event
          // if prevNetworkIds is missing a network ID that is in supportedNetworkIds,
          // tokens from that added network will now contribute to tokenBalance, even if there wasn't a funding event
          supportedNetworkIds.every((value) => prevNetworkIds.has(value))
        ) {
          AppAnalytics.track(AppEvents.account_funded)
        }
      }

      prevTokenBalance = tokenBalance
      prevNetworkIds = supportedNetworkIdsSet
    }

    yield* take()
  }
}

export async function fetchImportedTokenBalances(
  address: Address,
  importedTokens: TokenBalance[],
  knownTokenBalances: Record<string, FetchedTokenBalance>
) {
  const importedTokensWithBalance: StoredTokenBalances = {}

  const balanceRequests = importedTokens.map(async (importedToken) => {
    try {
      if (!importedToken) {
        return
      }

      let fetchedBalance
      if (knownTokenBalances[importedToken.tokenId]) {
        fetchedBalance = knownTokenBalances[importedToken.tokenId].balance
      } else {
        const contract = getContract({
          abi: erc20Abi,
          address: importedToken!.address as Address,
          client: {
            public: publicClient[networkIdToNetwork[importedToken.networkId]],
          },
        })
        fetchedBalance = (await contract.read.balanceOf([address])).toString()
      }

      const balance = new BigNumber(fetchedBalance).shiftedBy(-importedToken.decimals).toFixed()

      importedTokensWithBalance[importedToken.tokenId] = {
        ...importedToken,
        balance,
        priceUsd: undefined,
      }
    } catch (error) {
      Logger.error(
        TAG,
        `Error fetching imported token balance with address ${importedToken?.address}`,
        error
      )
    }
  })

  await Promise.all(balanceRequests)
  return importedTokensWithBalance
}

export function* tokensSaga() {
  yield* spawn(watchAccountFundedOrLiquidated)
}
