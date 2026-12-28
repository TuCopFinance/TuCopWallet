import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { walletCodeKind } from 'src/swap/activation/eligibility'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { Address } from 'viem'

// Whether the Dolares saga will run this wallet's legs as one batch. Its
// preview must then ask the same quote the batch signs (atomicBatch), or it
// shows Pesos the wallet never gets (Mento's fee lands only in batch quotes).
// Mirrors the saga's choice; a relay that fails later falls back to the leg
// loop, whose fresh quotes can only pay the same or more.
export async function dollarsSpendRunsBatch(
  walletAddress: string,
  walletConnectBlocks: boolean
): Promise<boolean> {
  if (!getFeatureGate(StatsigFeatureGates.WRI_DOLLARS_SPEND_7702_V1)) return false
  const code = await publicClient[Network.Celo].getCode({ address: walletAddress as Address })
  const kind = walletCodeKind(code)
  if (kind === 'target' || kind === 'previous') return true
  return kind === 'none' && !!networkConfig.activationTargetCelo && !walletConnectBlocks
}
