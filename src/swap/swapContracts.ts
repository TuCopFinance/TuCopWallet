import { Address } from 'viem'

// Celo mainnet contracts the wallet may call or approve for a swap. Source:
// backend swap-chain contract v1 (2026-12-26), section 6. The backend fails
// closed on the same list; the wallet checks again so a bad quote is never
// signed.

export type GuardedSwapProvider = 'squid' | 'uniswap-v4' | 'uniswap-v3' | 'mento'

export const SQUID_ROUTER: Address = '0xce16f69375520ab01377ce7b88f5ba8c48f8d666'

export const UNISWAP_UNIVERSAL_ROUTER: Address = '0x8b844f885672f333bc0042cb669255f93a4c1e6b'
export const PERMIT2: Address = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
export const UNISWAP_V3_SWAP_ROUTER_02: Address = '0x5615CDAb10dc425a742d643d949a7F474C01abc4'

export const MENTO_BROKER: Address = '0x777A8255cA72412f0d706dc03C9D1987306B4CaD'
export const MENTO_BIPOOL_MANAGER: Address = '0x22d9db95E6Ae61c104A7B6F6C78D7993B94ec901'
export const MENTO_ROUTER: Address = '0x4861840C2EfB2b98312B0aE34d86fD73E8f9B6f6'
export const MENTO_FPMM_FACTORY: Address = '0xa849b475FE5a4B5C9C3280152c7a1945b907613b'
export const MENTO_VIRTUAL_POOL_FACTORY: Address = '0x22abd4ADF6aab38aC1022352d496A07Acee5aCB3'
export const MENTO_POOL_FACTORIES: readonly Address[] = [
  MENTO_FPMM_FACTORY,
  MENTO_VIRTUAL_POOL_FACTORY,
]

// Fee recipient (TuCOP Safe) for fee transfers and sweeps the wallet signs.
// Typed nullable so a build can ship without it: while null, any quote that
// would move a fee to a recipient the wallet must check is refused.
export const SWAP_FEE_COLLECTOR: Address | null = '0x17CD032F61998cD0E8e9AF87c8390b98496b9354'

export const SWAP_TOKENS: readonly Address[] = [
  '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', // USDT
  '0xcebA9300f2b948710d2653dD7B07f33A8B32118C', // USDC
  '0x765de816845861e75a25fca122bb6898b8b1282a', // USDm
  '0x8a567e2ae79ca692bd748ab832081c45de4041ea', // COPm
  '0xaf37e8b6c9ed7f6318979f56fc287d76c30847ff', // XAUt0
  '0x471ece3750da237f93b8e339c536989b8978a438', // CELO
]

export interface SwapProviderContracts {
  // Contracts the swap tx itself (or a batch call) may target.
  targets: readonly Address[]
  // Contracts an ERC20 approve may name as spender.
  spenders: readonly Address[]
}

export const SWAP_PROVIDER_CONTRACTS: Record<GuardedSwapProvider, SwapProviderContracts> = {
  squid: { targets: [SQUID_ROUTER], spenders: [SQUID_ROUTER] },
  'uniswap-v4': { targets: [UNISWAP_UNIVERSAL_ROUTER, PERMIT2], spenders: [PERMIT2] },
  'uniswap-v3': { targets: [UNISWAP_V3_SWAP_ROUTER_02], spenders: [UNISWAP_V3_SWAP_ROUTER_02] },
  mento: { targets: [MENTO_BROKER, MENTO_ROUTER], spenders: [MENTO_BROKER, MENTO_ROUTER] },
}

// Highest fee percentage (0..100) the wallet accepts on any provider.
export const MAX_SWAP_FEE_PERCENTAGE = 1

// The backend signs Permit2 allowances for one year so a later swap can skip
// the approve. The amount is exact, so the window only matters for leftovers.
export const MAX_PERMIT2_APPROVE_SECONDS = 366 * 24 * 3600
