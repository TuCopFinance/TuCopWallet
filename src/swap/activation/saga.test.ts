import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { throwError } from 'redux-saga-test-plan/providers'
import { activateForSwap } from 'src/swap/activation/saga'
import { walletActivationDone, walletActivationFailed, walletActivationStart } from 'src/swap/slice'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { signAndRelayDelegation } from 'src/swap/activation/delegateRelay'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { createMockStore } from 'test/utils'

jest.mock('src/sentry/captureBusinessError')
jest.mock('src/swap/activation/delegateRelay', () => ({ signAndRelayDelegation: jest.fn() }))

const WALLET = '0x0000000000000000000000000000000000007e57'
const TARGET = '0x1111111111111111111111111111111111111111'
const client = publicClient[Network.Celo]
const designator = (address: string) => `0xef0100${address.slice(2).toLowerCase()}`

const state = (walletConnect: Record<string, unknown> = {}) =>
  createMockStore({
    web3: { account: WALLET },
    walletConnect: { sessions: [], pendingSessions: [], pendingActions: [], ...walletConnect },
  } as any).getState()

function run({
  code = '0x',
  pending = 3,
  latest = 3,
  walletConnect = {},
  pin = true,
  relay = true,
}: {
  code?: string
  pending?: number
  latest?: number
  walletConnect?: Record<string, unknown>
  pin?: boolean
  relay?: boolean
} = {}) {
  jest
    .spyOn(client, 'getTransactionCount')
    .mockImplementation(async ({ blockTag }: any) => (blockTag === 'pending' ? pending : latest))
  jest.mocked(signAndRelayDelegation).mockReturnValue(relay as any)
  return expectSaga(activateForSwap, walletActivationStart({ id: 'a1' }))
    .withState(state(walletConnect))
    .provide([
      [matchers.call([client, client.getCode], { address: WALLET }), code],
      [
        matchers.call.fn(getConnectedUnlockedAccount),
        pin ? WALLET : throwError(new Error('Cancelled PIN')),
      ],
    ])
}

describe('activateForSwap', () => {
  const original = networkConfig.activationTargetCelo
  beforeEach(() => {
    jest.clearAllMocks()
    ;(networkConfig as any).activationTargetCelo = TARGET
  })
  afterAll(() => {
    ;(networkConfig as any).activationTargetCelo = original
  })

  it('activates an empty wallet through the relay', async () => {
    await run()
      .put(walletActivationDone({ id: 'a1' }))
      .run()
    expect(signAndRelayDelegation).toHaveBeenCalledWith(WALLET)
  })

  it('does nothing more for a wallet already on the target', async () => {
    await run({ code: designator(TARGET) })
      .put(walletActivationDone({ id: 'a1' }))
      .run()
    expect(signAndRelayDelegation).not.toHaveBeenCalled()
  })

  it('moves a wallet on the previous executor to the target', async () => {
    await run({ code: designator(networkConfig.batchExecutorAddressCelo) })
      .put(walletActivationDone({ id: 'a1' }))
      .run()
    expect(signAndRelayDelegation).toHaveBeenCalledWith(WALLET)
  })

  it('never replaces a delegation to another contract', async () => {
    await run({ code: designator('0x2222222222222222222222222222222222222222') })
      .put(walletActivationFailed({ id: 'a1', reason: 'other_code' }))
      .run()
    expect(signAndRelayDelegation).not.toHaveBeenCalled()
  })

  it('never activates a wallet that uses WalletConnect', async () => {
    await run({ walletConnect: { lastUsedAt: Date.now() - 1000 } })
      .put(walletActivationFailed({ id: 'a1', reason: 'wallet_connect' }))
      .run()
    expect(signAndRelayDelegation).not.toHaveBeenCalled()
  })

  it('waits while another transaction is pending', async () => {
    await run({ pending: 4, latest: 3 })
      .put(walletActivationFailed({ id: 'a1', reason: 'pending_tx' }))
      .run()
    expect(signAndRelayDelegation).not.toHaveBeenCalled()
  })

  it('stops quietly when the PIN is not given', async () => {
    await run({ pin: false })
      .put(walletActivationFailed({ id: 'a1', reason: 'cancelled' }))
      .run()
    expect(signAndRelayDelegation).not.toHaveBeenCalled()
  })

  it('reports a relay refusal, with nothing moved', async () => {
    await run({ relay: false })
      .put(walletActivationFailed({ id: 'a1', reason: 'relay' }))
      .run()
    expect(signAndRelayDelegation).toHaveBeenCalledWith(WALLET)
  })
})
