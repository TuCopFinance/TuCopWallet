import BigNumber from 'bignumber.js'
import { TFunction } from 'i18next'
import { formatValueToDisplay, getTokenSymbol } from 'src/components/TokenDisplay'
import { TokenBalance, TokenBalances } from 'src/tokens/slice'
import { getTokenId } from 'src/tokens/utils'
import { NetworkId } from 'src/transactions/types'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { decodeFunctionData, erc20Abi } from 'viem'

interface DecodedPayment {
  token: TokenBalance
  amount: BigNumber
  to: string
}

/**
 * Reads what a dapp transaction sends: a native transfer or an ERC-20 transfer(to, amount).
 * Anything else returns null so the review never shows an invented amount.
 */
export function decodePayment(
  transaction: SerializableTransactionRequest | undefined,
  networkId: NetworkId,
  tokensById: TokenBalances
): DecodedPayment | null {
  if (!transaction?.to) {
    return null
  }
  const data = transaction.data
  const value = new BigNumber(transaction.value ?? 0)

  if (data && data !== '0x') {
    if (value.gt(0)) {
      return null
    }
    try {
      const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data })
      if (functionName !== 'transfer') {
        return null
      }
      const [to, rawAmount] = args
      const token = tokensById[getTokenId(networkId, transaction.to.toLowerCase())]
      if (!token) {
        return null
      }
      return {
        token,
        amount: new BigNumber(rawAmount.toString()).shiftedBy(-token.decimals),
        to,
      }
    } catch {
      return null
    }
  }

  if (value.gt(0)) {
    const token = tokensById[getTokenId(networkId)]
    if (!token) {
      return null
    }
    return { token, amount: value.shiftedBy(-token.decimals), to: transaction.to }
  }
  return null
}

export function tokenName(t: TFunction, token: TokenBalance) {
  return getTokenSymbol(t, token.symbol, token.tokenId) ?? token.symbol
}

export function formatPaymentAmount(t: TFunction, token: TokenBalance, amount: BigNumber) {
  return `${formatValueToDisplay(amount, token.symbol === 'XAUt0')} ${tokenName(t, token)}`
}
