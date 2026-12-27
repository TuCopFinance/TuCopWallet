import { EarnPosition } from 'src/positions/types'

export interface InvestmentProvider {
  name: string
  termsUrl: string | null
  risksUrl: string | null
}

const NEERU: InvestmentProvider = {
  name: 'Neeru Finance',
  termsUrl: 'https://neerufinance.xyz/terms',
  risksUrl: 'https://neerufinance.xyz/risks',
}

// Keyed by the pool's appId. The activity feed keeps its own generic names in
// PROVIDER_FALLBACK_NAMES (hooks.ts); this is who offers the investment.
const PROVIDERS: Record<string, InvestmentProvider> = {
  'neeru-vaults': NEERU,
  neeru: NEERU,
}

export function investmentProvider(
  pool: Pick<EarnPosition, 'appId' | 'appName'>
): InvestmentProvider | null {
  const known = PROVIDERS[pool.appId]
  if (known) return known
  return pool.appName ? { name: pool.appName, termsUrl: null, risksUrl: null } : null
}

export function providerNameForApp(appId: string): string | null {
  return PROVIDERS[appId]?.name ?? null
}
