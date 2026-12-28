import { RootState } from 'src/redux/reducers'
import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import networkConfig from 'src/web3/networkConfig'
import { Address } from 'viem'

// The account gets code once activated, and some dapp signatures (ERC-1271)
// stop working with it: never activate a wallet that uses WalletConnect.
const WALLET_CONNECT_QUIET_MS = 30 * 24 * 60 * 60 * 1000

const designator = (address: Address) => `0xef0100${address.slice(2).toLowerCase()}`

export type WalletCode = 'none' | 'target' | 'previous' | 'other'

// What the wallet's code says: not delegated, delegated to Simple7702Account
// (the target, also while no new activation is approved), delegated to our
// previous executor (moved to the target through the same relay), or
// delegated to anything else (never touched).
export function walletCodeKind(code: string | undefined): WalletCode {
  if (!code || code === '0x') return 'none'
  const lower = code.toLowerCase()
  if (lower === designator(networkConfig.simple7702AccountCelo)) return 'target'
  if (lower === designator(networkConfig.batchExecutorAddressCelo)) return 'previous'
  return 'other'
}

export function walletConnectBlocksActivation(state: RootState, now = Date.now()) {
  const { sessions, pendingSessions, lastUsedAt } = state.walletConnect
  if (sessions.length > 0 || pendingSessions.length > 0) return true
  return typeof lastUsedAt === 'number' && now - lastUsedAt < WALLET_CONNECT_QUIET_MS
}

// Whether Cambiar may ask the backend for a one-transaction quote that needs
// the wallet activated first.
export function canOfferActivation(state: RootState) {
  return (
    !!networkConfig.activationTargetCelo &&
    getFeatureGate(StatsigFeatureGates.SWAP_ONE_STEP_ACTIVATION) &&
    !walletConnectBlocksActivation(state)
  )
}
