import networkConfig from 'src/web3/networkConfig'

// How far a swap may sit from a fair price before nothing is signed. The
// quote guard reads these for every flow.
export const SWAP_PRICE_LIMITS = {
  // Price impact, or value lost at the app's prices, on top of our fee.
  maxImpactPercent: 5,
  // Between two dollar tokens a fair price is close to 1:1.
  maxDollarToDollarPercent: 1,
  // Gap between the quoted amount and the least the route guarantees. The
  // multi-coin Dolares swap asks for more because its small legs revert
  // under 1%; its legs all end in the same token, so this also caps the
  // whole swap.
  maxSlippagePercent: 1,
  maxMultiLegSlippagePercent: 1.5,
  // Routes round their minimum down: points allowed over the cap when
  // checking only, never when asking for a quote.
  slippageRoundingPercent: 0.05,
} as const

// Pesos and Oro pairs, on the least the route guarantees. Dollar pairs keep
// maxDollarToDollarPercent.
export const SWAP_LOSS_TIERS = {
  // Above this the review shows what the price costs.
  costNoticePercent: 2,
  // Above this nothing is signed unless the person accepts the loss.
  acceptPercent: SWAP_PRICE_LIMITS.maxImpactPercent,
  // Above this nothing is signed, accepted or not.
  stopPercent: 15,
} as const

// Slippage asked for on each leg of the multi-coin Dolares swap. Lives here,
// not in dollarsSpend/saga, because saga and saga7702 import each other and a
// constant read across that cycle can be undefined at load time.
export const MULTI_SWAP_SLIPPAGE_PERCENTAGE = String(SWAP_PRICE_LIMITS.maxMultiLegSlippagePercent)

function tokenAddress(tokenId: string): string {
  return (tokenId.split(':')[1] ?? '').toLowerCase()
}

const DOLLAR_TOKEN_ADDRESSES = [
  networkConfig.usdcTokenId,
  networkConfig.usdtTokenId,
  networkConfig.usdmTokenId,
]
  .filter(Boolean)
  .map(tokenAddress)

export function isDollarTokenAddress(address: string | null | undefined): boolean {
  return !!address && DOLLAR_TOKEN_ADDRESSES.includes(address.toLowerCase())
}
