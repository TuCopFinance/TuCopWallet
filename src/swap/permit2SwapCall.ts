import {
  assertPermit2SwapRequest,
  CopmSwapError,
  Permit2SwapExpectation,
} from 'src/swap/copmToExactUsdc'
import { UNISWAP_UNIVERSAL_ROUTER } from 'src/swap/swapContracts'
import { UniswapV4Permit2Metadata } from 'src/swap/types'
import { signAndBuildUniswapV4SwapTx } from 'src/swap/uniswapV4Saga'
import { Network } from 'src/transactions/types'
import { SerializableTransactionRequest } from 'src/viem/preparedTransactionSerialization'
import { call } from 'typed-redux-saga'

function sameAddress(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
}

// Signs the permit, asks build-tx for the router call and puts it in place of
// the placeholder swap, keeping the gas and fees the plan was priced with.
export function* fillPermit2Swap(
  transactions: SerializableTransactionRequest[],
  permit2: UniswapV4Permit2Metadata,
  expected: Permit2SwapExpectation
) {
  assertPermit2SwapRequest(permit2, expected)
  const placeholder = transactions[transactions.length - 1]
  if (
    !placeholder ||
    !sameAddress(placeholder.to, UNISWAP_UNIVERSAL_ROUTER) ||
    (placeholder.data !== undefined && placeholder.data !== '0x')
  ) {
    throw new CopmSwapError('invalid_quote', 'permit2 plan has no placeholder swap')
  }
  const built = yield* call(signAndBuildUniswapV4SwapTx, permit2, Network.Celo)
  if (!sameAddress(built.from, expected.walletAddress)) {
    throw new CopmSwapError('invalid_quote', 'permit2 signed by another wallet')
  }
  if (!sameAddress(built.to, UNISWAP_UNIVERSAL_ROUTER)) {
    throw new CopmSwapError('invalid_quote', 'build-tx target is not the router')
  }
  if (built.value !== BigInt(0)) {
    throw new CopmSwapError('invalid_quote', 'build-tx carries value')
  }
  if (!built.data || built.data === '0x') {
    throw new CopmSwapError('invalid_quote', 'build-tx has no calldata')
  }
  const filled: SerializableTransactionRequest[] = [
    ...transactions.slice(0, -1),
    { ...placeholder, data: built.data },
  ]
  return filled
}
