import { call } from 'typed-redux-saga'
import { ActivationCheck, checkActivation, isOnTarget } from 'src/swap/activation/check'
import { Network } from 'src/transactions/types'
import { fetchWithTimeout } from 'src/utils/fetchWithTimeout'
import Logger from 'src/utils/Logger'
import { getViemWallet } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { delegateRelayHeaders } from 'src/wri/relayHeaders'

const TAG = 'swap/activation/delegateRelay'

// The relay may queue up to 15 s and wait up to 30 s for the receipt.
const DELEGATE_RELAY_TIMEOUT_MS = 60_000

// Sign an EIP-7702 authorization for the BatchExecutor and ask the backend's
// sponsored relay to submit it. Returns true when the relay confirms the EOA
// is delegated. Single attempt, no Retry-After loop: the caller decides
// whether to try again.
export function* signAndRelayDelegation(walletAddress: string) {
  const target = networkConfig.activationTargetCelo
  if (!target) {
    Logger.warn(TAG, 'delegate-relay: no activation target; not delegating')
    return false
  }
  const check: ActivationCheck = yield* call(checkActivation, walletAddress)
  if (check === 'ready') return true
  if (check !== 'activate') {
    Logger.warn(TAG, `delegate-relay: not activating (${check})`)
    return false
  }
  let sent = false
  try {
    const wallet = yield* call(getViemWallet, networkConfig.viemChain[Network.Celo])
    if (!wallet.account) {
      Logger.warn(TAG, 'delegate-relay: viem wallet has no account; cannot sign')
      return false
    }
    // Prompts the PIN if cache is cold. Same flow the dollarsSpend saga uses
    // before signing the authorization.
    yield* call(getConnectedUnlockedAccount)

    const auth = yield* call(() =>
      wallet.signAuthorization({
        account: wallet.account!,
        contractAddress: target,
      })
    )

    // viem returns bigint chainId/nonce; backend wants hex strings (matches
    // the relay body format used by dollarsSpend/saga.ts).
    const relayBody = {
      userAddress: walletAddress,
      signedAuthorization: {
        chainId: `0x${auth.chainId.toString(16)}`,
        address: target,
        nonce: `0x${auth.nonce.toString(16)}`,
        yParity: auth.yParity === 0 ? '0x0' : '0x1',
        r: auth.r,
        s: auth.s,
      },
    }

    const headers = yield* call(delegateRelayHeaders, walletAddress)
    sent = true
    const res: Response = yield* call(
      fetchWithTimeout,
      networkConfig.wriDelegateRelayUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(relayBody),
      },
      DELEGATE_RELAY_TIMEOUT_MS
    )

    if (!res.ok) {
      Logger.warn(TAG, `delegate-relay returned ${res.status}; not delegated`)
      // "relay tx unconfirmed/unverified": the tx may still have mined.
      if (res.status !== 502) return false
      return yield* call(isOnTarget, walletAddress)
    }

    const body = (yield* call(() => res.json())) as { status?: string }
    if (body.status === 'delegated' || body.status === 'already_delegated') {
      // Backend's delegate-relay does an internal post-mining getCode poll, so
      // when it returns "delegated" the effect is already visible on-chain.
      Logger.info(TAG, `delegate-relay confirmed ${body.status} for ${walletAddress}`)
      return true
    }
    Logger.warn(TAG, `delegate-relay returned unexpected status="${body.status ?? '<none>'}"`)

    // Defensive belt-and-suspenders: re-check on-chain in case the relay
    // gave a non-standard 200 body but the tx actually mined.
    return yield* call(isOnTarget, walletAddress)
  } catch (err) {
    Logger.warn(TAG, `delegate-relay threw: ${err instanceof Error ? err.message : String(err)}`)
    // A timeout after the request left: the relay may still have mined it.
    if (!sent) return false
    try {
      return yield* call(isOnTarget, walletAddress)
    } catch {
      return false
    }
  }
}
