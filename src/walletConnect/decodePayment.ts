import BigNumber from 'bignumber.js'
import { TFunction } from 'i18next'
import {
  formatTokenAmountToDisplay,
  formatValueToDisplay,
  getTokenSymbol,
} from 'src/components/TokenDisplay'
import { APPROX_SYMBOL } from 'src/components/TokenEnterAmount'
import { TokenBalance, TokenBalances } from 'src/tokens/slice'
import { getTokenId } from 'src/tokens/utils'
import { NetworkId } from 'src/transactions/types'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { decodeFunctionData, erc20Abi } from 'viem'

const UNLIMITED_THRESHOLD = new BigNumber(2).pow(159)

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

const DOLLAR_SYMBOLS = new Set(['USDm', 'USDC', 'USDT'])

// Pesos whole and Dollars with 2 decimals, both rounded up so the screen never shows less
// than what is signed; a rounded amount carries the approximate sign.
export function formatPaymentAmount(t: TFunction, token: TokenBalance, amount: BigNumber) {
  const decimals = token.symbol === 'COPm' ? 0 : DOLLAR_SYMBOLS.has(token.symbol) ? 2 : null
  if (decimals === null) {
    return `${formatValueToDisplay(amount, token.symbol === 'XAUt0')} ${tokenName(t, token)}`
  }
  const shown = amount.decimalPlaces(decimals, BigNumber.ROUND_UP)
  const approx = shown.eq(amount) ? '' : `${APPROX_SYMBOL} `
  return `${approx}${shown.toFormat(decimals)} ${tokenName(t, token)}`
}

export function formatFeeAmount(t: TFunction, token: TokenBalance, amount: BigNumber) {
  return `${formatTokenAmountToDisplay(amount, token.symbol)} ${tokenName(t, token)}`
}

export interface AllowanceItem {
  tokenAddress: string
  rawAmount?: string
}

export interface DecodedAllowance {
  spender: string
  items: AllowanceItem[]
}

/**
 * Reads an ERC-20 approve(spender, amount). Returns null for any other call.
 */
export function decodeApproval(
  transaction: SerializableTransactionRequest | undefined
): DecodedAllowance | null {
  const data = transaction?.data
  if (!transaction?.to || !data || data === '0x') {
    return null
  }
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data })
    if (functionName !== 'approve') {
      return null
    }
    const [spender, rawAmount] = args
    return { spender, items: [{ tokenAddress: transaction.to, rawAmount: rawAmount.toString() }] }
  } catch {
    return null
  }
}

/**
 * Native value sent along with a contract call, or null when there is none.
 */
export function decodeCallValue(
  transaction: SerializableTransactionRequest | undefined,
  networkId: NetworkId,
  tokensById: TokenBalances
): { token: TokenBalance; amount: BigNumber } | null {
  const value = new BigNumber(transaction?.value ?? 0)
  const token = tokensById[getTokenId(networkId)]
  if (!transaction?.data || transaction.data === '0x' || !value.gt(0) || !token) {
    return null
  }
  return { token, amount: value.shiftedBy(-token.decimals) }
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return value.toString()
  }
  return undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function parseTypedData(params: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(params)) {
    return undefined
  }
  for (const param of params) {
    if (typeof param === 'string' && param.trim().startsWith('{')) {
      try {
        return asRecord(JSON.parse(param))
      } catch {
        return undefined
      }
    }
    const record = asRecord(param)
    if (record) {
      return record
    }
  }
  return undefined
}

/**
 * Reads a typed-data signature that grants spending (EIP-2612 Permit, Permit2, or any message
 * with a spender and an amount). A signature like this moves money without a transaction.
 */
export function decodeTypedDataAllowance(params: unknown): DecodedAllowance | null {
  const typedData = parseTypedData(params)
  const message = asRecord(typedData?.message)
  if (!typedData || !message) {
    return null
  }
  const primaryType = asString(typedData.primaryType) ?? ''
  const spender = asString(message.spender) ?? asString(message.operator) ?? ''
  const amount = asString(message.value) ?? asString(message.amount)
  if (!primaryType.startsWith('Permit') && !(spender && amount !== undefined)) {
    return null
  }

  const items: AllowanceItem[] = []
  const pushDetails = (details: unknown) => {
    const record = asRecord(details)
    const tokenAddress = asString(record?.token)
    if (tokenAddress) {
      items.push({ tokenAddress, rawAmount: asString(record?.amount) })
    }
  }
  if (Array.isArray(message.details)) {
    message.details.forEach(pushDetails)
  } else if (message.details) {
    pushDetails(message.details)
  } else if (Array.isArray(message.permitted)) {
    message.permitted.forEach(pushDetails)
  } else if (message.permitted) {
    pushDetails(message.permitted)
  } else {
    const domain = asRecord(typedData.domain)
    const tokenAddress = asString(message.token) ?? asString(domain?.verifyingContract)
    if (tokenAddress) {
      items.push({ tokenAddress, rawAmount: amount })
    }
  }
  return { spender, items }
}

/**
 * One line per token the allowance covers: "hasta 25.00 Pesos", "todo tu saldo de Pesos",
 * or the full contract address when the token is not one we know.
 */
export function describeAllowance(
  t: TFunction,
  allowance: DecodedAllowance,
  networkId: NetworkId,
  tokensById: TokenBalances
): string {
  if (allowance.items.length === 0) {
    return t('dappRequest.allowance.unknownAmount')
  }
  return allowance.items
    .map(({ tokenAddress, rawAmount }) => {
      const token = tokensById[getTokenId(networkId, tokenAddress.toLowerCase())]
      if (!token) {
        return t('dappRequest.allowance.unknownToken', { address: tokenAddress })
      }
      const raw = rawAmount !== undefined ? new BigNumber(rawAmount) : undefined
      if (!raw || raw.isNaN() || raw.gte(UNLIMITED_THRESHOLD)) {
        return t('dappRequest.allowance.all', { tokenName: tokenName(t, token) })
      }
      return t('dappRequest.allowance.upTo', {
        amount: formatPaymentAmount(t, token, raw.shiftedBy(-token.decimals)),
      })
    })
    .join(', ')
}
