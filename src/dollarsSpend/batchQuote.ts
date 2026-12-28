import { getFeatureGate } from 'src/statsig'
import { StatsigFeatureGates } from 'src/statsig/types'
import { walletCodeKind } from 'src/swap/activation/eligibility'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { Address } from 'viem'

// How the Dolares saga will run this wallet's legs: 'ready' (one batch on an
// activated wallet), 'activate' (one batch once the saga activates it) or
// 'none' (the leg loop). A batch preview must ask the same quote the batch
// signs (atomicBatch), or it shows Pesos the wallet never gets (Mento's fee
// lands only in batch quotes); 'activate' also tells the backend to price it
// as activated. Mirrors the saga's choice; a relay that fails later falls
// back to the leg loop, whose fresh quotes can only pay the same or more.
export type DollarsSpendBatch = 'none' | 'ready' | 'activate'

export async function dollarsSpendBatchPlan(
  walletAddress: string,
  walletConnectBlocks: boolean
): Promise<DollarsSpendBatch> {
  if (!getFeatureGate(StatsigFeatureGates.WRI_DOLLARS_SPEND_7702_V1)) return 'none'
  const code = await publicClient[Network.Celo].getCode({ address: walletAddress as Address })
  const kind = walletCodeKind(code)
  if (kind === 'target' || kind === 'previous') return 'ready'
  return kind === 'none' && !!networkConfig.activationTargetCelo && !walletConnectBlocks
    ? 'activate'
    : 'none'
}
