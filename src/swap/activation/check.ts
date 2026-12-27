import { RootState } from 'src/redux/reducers'
import { walletCodeKind, walletConnectBlocksActivation } from 'src/swap/activation/eligibility'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { call, select } from 'typed-redux-saga'
import { Address } from 'viem'

// ready: the wallet can run a batch now. activate: it may be activated (or
// moved from our previous executor) to the approved target. Anything else is
// why it must not be touched.
export type ActivationCheck =
  | 'ready'
  | 'activate'
  | 'no_target'
  | 'other_code'
  | 'wallet_connect'
  | 'pending_tx'

// The one place every activation path (Cambiar, Dolares, fee bootstrap) asks
// before it signs an authorization.
export function* checkActivation(walletAddress: string) {
  const address = walletAddress as Address
  const client = publicClient[Network.Celo]
  const code = yield* call([client, client.getCode], { address })
  const kind = walletCodeKind(code)
  const target = networkConfig.activationTargetCelo
  if (kind === 'target') return 'ready' as ActivationCheck
  // Never replace a delegation to a contract that is not ours.
  if (kind === 'other') return 'other_code' as ActivationCheck
  // Without an approved target the previous executor still runs batches and
  // nobody new is activated.
  if (!target) return (kind === 'previous' ? 'ready' : 'no_target') as ActivationCheck

  const blocked = yield* select((state: RootState) => walletConnectBlocksActivation(state))
  if (blocked) return 'wallet_connect' as ActivationCheck

  // The authorization is signed with the pending nonce and the relay wants
  // the mined one: they only match with nothing pending.
  const [pending, latest] = yield* call(() =>
    Promise.all([
      client.getTransactionCount({ address, blockTag: 'pending' }),
      client.getTransactionCount({ address, blockTag: 'latest' }),
    ])
  )
  if (pending !== latest) return 'pending_tx' as ActivationCheck
  return 'activate' as ActivationCheck
}

export function* readWalletCode(walletAddress: string) {
  const client = publicClient[Network.Celo]
  const code = yield* call([client, client.getCode], { address: walletAddress as Address })
  return walletCodeKind(code)
}

// Whether the wallet's code is now the approved target (after a relay answer
// that did not confirm it, or a timeout).
export function* isOnTarget(walletAddress: string) {
  const kind = yield* call(readWalletCode, walletAddress)
  return kind === 'target'
}
