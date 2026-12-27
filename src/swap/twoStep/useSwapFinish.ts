import BigNumber from 'bignumber.js'
import { useEffect, useMemo, useState } from 'react'
import { inFlightByIdSelector } from 'src/lib/useTransactionInFlight/selectors'
import { useDispatch, useSelector } from 'src/redux/hooks'
import { getDynamicConfigParams } from 'src/statsig'
import { DynamicConfigs } from 'src/statsig/constants'
import { StatsigDynamicConfigs } from 'src/statsig/types'
import { swapStart } from 'src/swap/slice'
import {
  isLossNeedsAcceptanceError,
  lossOffer,
  quoteRefusalDetail,
  showsPriceCost,
} from 'src/swap/quoteGuards'
import { twoStepRemoved, twoStepStep2Started } from 'src/swap/twoStep/slice'
import { Field } from 'src/swap/types'
import { useLossAcceptance } from 'src/swap/useLossAcceptance'
import useSwapQuote from 'src/swap/useSwapQuote'
import { cappedSlippagePercentage } from 'src/swap/useSwapFlow'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { getSupportedNetworkIdsForSwap } from 'src/tokens/utils'
import { getSerializablePreparedTransactions } from 'src/viem/preparedTransactionSerialization'
import { getFeeCurrencyAndAmounts } from 'src/viem/prepareTransactions'
import networkConfig, { networkIdToNetwork } from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'
import { publicClient } from 'src/viem'
import { Address, erc20Abi } from 'viem'
import Logger from 'src/utils/Logger'
import { v4 as uuidv4 } from 'uuid'

const TAG = 'swap/twoStep/useSwapFinish'

// The Dolares were used elsewhere when the balance is under what step 1
// delivered by more than a cent (Auditor, 2026-12-27).
const USED_ELSEWHERE_UNITS = new BigNumber(10_000)

export type SwapFinishIssue =
  | { kind: 'acceptLoss' }
  // A measured loss over 15%: only "Dejar en Dolares por ahora".
  | { kind: 'refused' }
  // No quote for another reason (offline, provider down, no price): retry.
  | { kind: 'unavailable' }
  | { kind: 'feeMissing' }
  | { kind: 'failed' }

// A quote older than this is asked again before signing step 2.
const QUOTE_MAX_AGE_MS = 30_000
// Wait before reading a low balance again.
export const RECHECK_MS = 4_000

const isTokenRefusal = (error: unknown) =>
  error instanceof Error && /(invalid|expired) twoStepToken/.test(error.message)

export function useSwapFinish(id: string) {
  const dispatch = useDispatch()
  const record = useSelector((state) => state.twoStepSwap.byId[id])
  const tokensById = useSelector((state) =>
    tokensByIdSelector(state, getSupportedNetworkIdsForSwap())
  )
  const dollars = record ? tokensById[record.intermediateTokenId] : undefined
  const pesos = record ? tokensById[record.finalTokenId] : undefined

  const { maxSlippagePercentage: configSlippage, enableAppFee } = getDynamicConfigParams(
    DynamicConfigs[StatsigDynamicConfigs.SWAP_CONFIG]
  )
  const slippagePercentage = cappedSlippagePercentage(configSlippage)
  const { quote, refreshQuote, fetchSwapQuoteError, fetchingSwapQuote } = useSwapQuote({
    networkId: dollars?.networkId ?? networkConfig.defaultNetworkId,
    slippagePercentage,
    enableAppFee,
  })

  // The token stops working once refused or past its time; then the same
  // screen asks a plain quote, braked for this step alone.
  const [tokenRefused, setTokenRefused] = useState(false)
  const [decreasedTo, setDecreasedTo] = useState<BigNumber | null>(null)
  useEffect(() => {
    if (isTokenRefusal(fetchSwapQuoteError)) setTokenRefused(true)
  }, [fetchSwapQuoteError])
  const expiresAt = record ? Date.parse(record.nextLeg.expiresAt) : NaN
  const withToken = !tokenRefused && Number.isFinite(expiresAt) && expiresAt > Date.now()

  const receivedUnits = new BigNumber(record?.receivedAmount ?? 0)
  // The stored balance can predate step 1's receipt (the refresh after a swap
  // may be skipped), so the Dolares on chain decide, read once step 1 settled.
  const walletAddress = useSelector(walletAddressSelector)
  const [chainUnits, setChainUnits] = useState<BigNumber | null>(null)
  const [balanceReadFailed, setBalanceReadFailed] = useState(false)
  const [balanceReadTry, setBalanceReadTry] = useState(0)
  const tokenAddress = dollars?.address
  useEffect(() => {
    if (record?.status !== 'awaiting_step2' || !walletAddress || !tokenAddress || !dollars) return
    let active = true
    setBalanceReadFailed(false)
    publicClient[networkIdToNetwork[dollars.networkId]]
      .readContract({
        address: tokenAddress as Address,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [walletAddress as Address],
      })
      .then((raw) => {
        if (active) setChainUnits(new BigNumber(raw.toString()))
      })
      .catch((error) => {
        Logger.warn(TAG, 'Step 2 balance read failed', error?.name)
        if (active) setBalanceReadFailed(true)
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.status, walletAddress, tokenAddress, balanceReadTry])
  const storedUnits = dollars?.balance ? dollars.balance.shiftedBy(dollars.decimals) : null
  const balanceUnits = chainUnits ?? storedUnits
  // What the row and the sell amount count: never more than arrived, than
  // step 2 may sell, or than the wallet holds now.
  const sellAmount = useMemo(() => {
    if (!record || !dollars) return new BigNumber(0)
    let units = BigNumber.min(receivedUnits, new BigNumber(record.nextLeg.maxSellAmount))
    if (balanceUnits) units = BigNumber.min(units, balanceUnits)
    let amount = units
      .shiftedBy(-dollars.decimals)
      .decimalPlaces(dollars.decimals, BigNumber.ROUND_DOWN)
    if (decreasedTo) amount = BigNumber.min(amount, decreasedTo)
    return amount.gt(0) ? amount : new BigNumber(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.receivedAmount, record?.nextLeg.maxSellAmount, balanceUnits?.toString(), decreasedTo])

  const offer =
    fetchingSwapQuote || !dollars || !pesos
      ? null
      : lossOffer(fetchSwapQuoteError, dollars, pesos, sellAmount, slippagePercentage)
  const acceptance = useLossAcceptance(`${id}|${sellAmount.toString()}`, offer, fetchSwapQuoteError)
  const acceptedBps = acceptance.accepted?.totalBps

  const quoteMatches =
    !!quote &&
    !!dollars &&
    !!pesos &&
    quote.fromTokenId === dollars.tokenId &&
    quote.toTokenId === pesos.tokenId &&
    quote.swapAmount.eq(sellAmount) &&
    quote.acceptedLossBps === acceptedBps

  const fetchQuote = () => {
    if (!record || record.status !== 'awaiting_step2' || !dollars || !pesos) return
    if (!sellAmount.gt(0)) return
    refreshQuote(
      dollars,
      pesos,
      { [Field.FROM]: sellAmount, [Field.TO]: new BigNumber(0) },
      Field.FROM,
      acceptedBps,
      withToken ? record.nextLeg.token : undefined
    ).catch((error) => {
      Logger.warn(TAG, 'Step 2 quote failed', error?.name)
    })
  }

  useEffect(() => {
    if (quoteMatches) return
    fetchQuote()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellAmount.toString(), acceptedBps, withToken, quoteMatches, record?.status])

  // A fee paid in USDT comes out of the same Dolares: sell a bit less once.
  const prepared = quoteMatches ? quote.preparedTransactions : null
  useEffect(() => {
    if (prepared?.type === 'need-decrease-spend-amount-for-gas' && !decreasedTo) {
      setDecreasedTo(prepared.decreasedSpendAmount)
    }
  }, [prepared, decreasedTo])

  // The Dolares were used elsewhere: there is nothing left to finish. Only
  // the balance read on chain after step 1 decides, never the stored one.
  // A node a block behind can still show the old balance: a low read is
  // read again a few seconds later, and only two low reads remove it.
  useEffect(() => {
    if (record?.status !== 'awaiting_step2' || !chainUnits || !dollars || !walletAddress) return
    if (!chainUnits.lt(receivedUnits.minus(USED_ELSEWHERE_UNITS))) return
    let active = true
    const timer = setTimeout(() => {
      publicClient[networkIdToNetwork[dollars.networkId]]
        .readContract({
          address: dollars.address as Address,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [walletAddress as Address],
        })
        .then((raw) => {
          if (!active) return
          const again = new BigNumber(raw.toString())
          if (again.lt(receivedUnits.minus(USED_ELSEWHERE_UNITS))) {
            dispatch(twoStepRemoved({ id }))
          } else {
            setChainUnits(again)
          }
        })
        .catch((error) => {
          Logger.warn(TAG, 'Step 2 balance re-read failed', error?.name)
        })
    }, RECHECK_MS)
    return () => {
      active = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.status, chainUnits?.toString()])

  const issue: SwapFinishIssue | null = (() => {
    if (!record || record.status === 'failed') return { kind: 'failed' }
    if (balanceReadFailed && chainUnits === null) return { kind: 'unavailable' }
    if (fetchingSwapQuote) return null
    if (offer) return { kind: 'acceptLoss' }
    // Any other refusal or failure leaves the Dolares where they are.
    if (fetchSwapQuoteError && !isTokenRefusal(fetchSwapQuoteError)) {
      const detail = quoteRefusalDetail(fetchSwapQuoteError)
      return isLossNeedsAcceptanceError(fetchSwapQuoteError) ||
        detail === 'loss_too_large' ||
        detail === 'amount_too_large'
        ? { kind: 'refused' }
        : { kind: 'unavailable' }
    }
    if (prepared?.type === 'not-enough-balance-for-gas') return { kind: 'feeMissing' }
    return null
  })()

  const lossToAccept = offer ?? (acceptance.accepted && quoteMatches ? acceptance.accepted : null)
  // Sent once: never offered again until its receipt or proof it never went out.
  const step2Sent = !!record?.step2SwapId
  // The hash is saved on the record only when the receipt wait fails; while
  // it waits, it lives in the in-flight entry.
  const step2FlowHash = useSelector((state) => {
    if (!record?.step2SwapId) return null
    const hash = inFlightByIdSelector(state, `swap-${record.step2SwapId}`)?.pollContext?.hash
    return typeof hash === 'string' && hash.startsWith('0x') ? hash : null
  })
  const step2Hash = record?.step2TxHash ?? step2FlowHash
  // Wait for the balance on chain: a stale stored one would sell too little.
  const canConfirm =
    !step2Sent &&
    chainUnits !== null &&
    !!quoteMatches &&
    prepared?.type === 'possible' &&
    !fetchingSwapQuote &&
    (!lossToAccept || !!acceptance.accepted) &&
    (issue === null || issue.kind === 'acceptLoss')

  const networkFee = useMemo(() => {
    if (!prepared || prepared.type !== 'possible') return undefined
    const { feeCurrency, estimatedFeeAmount } = getFeeCurrencyAndAmounts(prepared)
    return feeCurrency && estimatedFeeAmount
      ? { token: feeCurrency, amount: estimatedFeeAmount }
      : undefined
  }, [prepared])

  const receiveAmount = quoteMatches ? sellAmount.multipliedBy(quote.price) : null
  const priceCost = quoteMatches && showsPriceCost(quote.priceCost) ? quote.priceCost : null

  // Never signed by itself: only the person's tap on "Confirmar paso 2 de 2".
  const confirm = (pinReason: string) => {
    if (!canConfirm || !quote || !dollars || !pesos || prepared?.type !== 'possible') return null
    if (Date.now() - quote.receivedAt > QUOTE_MAX_AGE_MS) {
      fetchQuote()
      return null
    }
    const swapId = uuidv4()
    dispatch(twoStepStep2Started({ id, swapId }))
    dispatch(
      swapStart({
        swapId,
        origin: 'home',
        pinReason,
        quote: {
          preparedTransactions: getSerializablePreparedTransactions(prepared.transactions),
          receivedAt: quote.receivedAt,
          price: quote.price,
          appFeePercentageIncludedInPrice: quote.appFeePercentageIncludedInPrice,
          provider: quote.provider,
          estimatedPriceImpact: quote.estimatedPriceImpact,
          allowanceTarget: quote.allowanceTarget,
          swapType: quote.swapType,
          permit2: quote.permit2,
          batchCalls: quote.batchCalls,
        },
        userInput: {
          fromTokenId: dollars.tokenId,
          toTokenId: pesos.tokenId,
          swapAmount: {
            [Field.FROM]: sellAmount.toString(),
            [Field.TO]: receiveAmount?.toString() ?? '0',
          },
          updatedField: Field.FROM,
        },
        areSwapTokensShuffled: false,
      })
    )
    return swapId
  }

  const remove = () => dispatch(twoStepRemoved({ id }))
  const refresh = () => {
    if (chainUnits === null) setBalanceReadTry((n) => n + 1)
    fetchQuote()
  }

  return {
    record,
    dollars,
    pesos,
    sellAmount,
    // What the Inicio row and the screen show as waiting: never above what
    // the wallet holds.
    waitingAmount:
      dollars && balanceUnits
        ? BigNumber.min(receivedUnits, balanceUnits).shiftedBy(-dollars.decimals)
        : dollars
          ? receivedUnits.shiftedBy(-dollars.decimals)
          : new BigNumber(0),
    bothSteps: withToken,
    step2Sent,
    step2Hash,
    loading: fetchingSwapQuote || (!quoteMatches && !fetchSwapQuoteError && sellAmount.gt(0)),
    quote: quoteMatches ? quote : null,
    receiveAmount,
    priceCost,
    networkFee,
    issue,
    lossToAccept,
    lossAccepted: !!acceptance.accepted,
    lossChanged: acceptance.changed,
    acceptLoss: acceptance.accept,
    unacceptLoss: acceptance.unaccept,
    canConfirm,
    confirm,
    remove,
    refresh,
  }
}
