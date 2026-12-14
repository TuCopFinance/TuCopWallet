import BigNumber from 'bignumber.js'
import { useEffect, useMemo, useState } from 'react'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import {
  getEarthquakeDonationConfig,
  EarthquakeDonationConfig,
} from 'src/donation/earthquake/config'
import { useSelector } from 'src/redux/hooks'
import { useCOPm } from 'src/tokens/hooks'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import Logger from 'src/utils/Logger'
import {
  getFeeCurrencyAndAmounts,
  prepareERC20TransferTransaction,
  PreparedTransactionsResult,
} from 'src/viem/prepareTransactions'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

const TAG = 'donation/earthquake/useDonationPrepare'
const DEBOUNCE_MS = 300
const FALLBACK_CONFIG: EarthquakeDonationConfig = {
  destinationAddress: '0x0000000000000000000000000000000000000000',
  matchPercentage: 0,
  presetAmounts: [],
  refiInstagramUrl: '',
  refiTwitterUrl: '',
  safeExplorerUrl: '',
}

export function useDonationConfig(): EarthquakeDonationConfig {
  return useMemo(() => {
    try {
      return getEarthquakeDonationConfig()
    } catch (error) {
      Logger.warn(TAG, 'Could not read the donation config', error)
      return FALLBACK_CONFIG
    }
  }, [])
}

export function matchFor(amount: BigNumber, matchPercentage: number) {
  return amount.multipliedBy(matchPercentage).dividedBy(100).integerValue(BigNumber.ROUND_DOWN)
}

// Prepares the same COPm transfer the donation saga sends, so the amount and
// review steps show its network fee and whether it has to be lowered for gas.
export function useDonationPrepare(amount: BigNumber | null, refreshKey = 0) {
  const walletAddress = useSelector(walletAddressSelector)
  const feeCurrencies = useSelector((state) =>
    feeCurrenciesSelector(state, networkConfig.defaultNetworkId)
  )
  const copm = useCOPm()
  const { destinationAddress } = useDonationConfig()
  const [result, setResult] = useState<PreparedTransactionsResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const key = amount?.toFixed() ?? ''

  useEffect(() => {
    setResult(null)
    setFailed(false)
    if (!amount || !amount.gt(0) || !walletAddress) {
      setLoading(false)
      return
    }
    const sendToken = feeCurrencies.find((token) => token.tokenId === networkConfig.copmTokenId)
    if (!sendToken?.address) {
      setLoading(false)
      return
    }
    let live = true
    setLoading(true)
    const timer = setTimeout(() => {
      prepareERC20TransferTransaction({
        fromWalletAddress: walletAddress,
        toWalletAddress: destinationAddress,
        sendToken: sendToken as any,
        amount: BigInt(amount.shiftedBy(18).integerValue(BigNumber.ROUND_DOWN).toFixed(0)),
        feeCurrencies,
      })
        .then((prepared) => {
          if (live) setResult(prepared)
        })
        .catch((error) => {
          Logger.warn(TAG, 'Could not prepare the donation', error)
          if (live) setFailed(true)
        })
        .finally(() => {
          if (live) setLoading(false)
        })
    }, DEBOUNCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key, refreshKey, walletAddress, feeCurrencies, destinationAddress])

  const feeLabel = useMemo(() => {
    const { maxFeeAmount, feeCurrency } = getFeeCurrencyAndAmounts(result ?? undefined)
    if (!maxFeeAmount || !feeCurrency) return undefined
    if (feeCurrency.tokenId === copm?.tokenId) {
      return copLabel(BigNumber.max(maxFeeAmount.integerValue(BigNumber.ROUND_UP), 1))
    }
    const feeUsd = maxFeeAmount.times(feeCurrency.priceUsd ?? 0)
    const copPerUsd = copm?.priceUsd ? new BigNumber(1).div(copm.priceUsd) : null
    return copPerUsd
      ? copLabel(BigNumber.max(feeUsd.times(copPerUsd).integerValue(BigNumber.ROUND_UP), 1))
      : usdLabel(BigNumber.max(feeUsd, 0.01))
  }, [result, copm])

  return { result, loading, failed, feeLabel }
}
