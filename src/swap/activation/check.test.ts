import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { checkActivation, isOnTarget } from 'src/swap/activation/check'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

const WALLET = '0x0000000000000000000000000000000000007e57'
const TARGET = '0x1111111111111111111111111111111111111111'
const client = publicClient[Network.Celo]
const designator = (address: string) => `0xef0100${address.slice(2).toLowerCase()}`
const PREVIOUS = designator(networkConfig.batchExecutorAddressCelo)

const state = (walletConnect: Record<string, unknown> = {}) =>
  createMockStore({
    walletConnect: { sessions: [], pendingSessions: [], pendingActions: [], ...walletConnect },
  } as any).getState()

async function check(
  code: string,
  { pending = 3, latest = 3, walletConnect = {} } = {}
): Promise<unknown> {
  jest
    .spyOn(client, 'getTransactionCount')
    .mockImplementation(async ({ blockTag }: any) => (blockTag === 'pending' ? pending : latest))
  const { returnValue } = await expectSaga(checkActivation, WALLET)
    .withState(state(walletConnect))
    .provide([[matchers.call([client, client.getCode], { address: WALLET }), code]])
    .run()
  return returnValue
}

describe('checkActivation', () => {
  const original = networkConfig.activationTargetCelo
  afterEach(() => {
    ;(networkConfig as any).activationTargetCelo = original
    jest.restoreAllMocks()
  })

  describe('with an approved target', () => {
    beforeEach(() => {
      ;(networkConfig as any).activationTargetCelo = TARGET
    })

    it('a wallet on the target is ready', async () => {
      expect(await check(designator(TARGET))).toBe('ready')
    })
    it('a wallet on the previous executor is moved', async () => {
      expect(await check(PREVIOUS)).toBe('activate')
    })
    it('an empty wallet is activated', async () => {
      expect(await check('0x')).toBe('activate')
    })
    it('other code is never touched', async () => {
      expect(await check(designator('0x2222222222222222222222222222222222222222'))).toBe(
        'other_code'
      )
    })
    it('dapp use in the last 30 days blocks it', async () => {
      expect(await check('0x', { walletConnect: { lastUsedAt: Date.now() - 1000 } })).toBe(
        'wallet_connect'
      )
    })
    it('a pending transaction blocks it', async () => {
      expect(await check('0x', { pending: 4 })).toBe('pending_tx')
    })
  })

  describe('without a target', () => {
    beforeEach(() => {
      ;(networkConfig as any).activationTargetCelo = null
    })

    it('the previous executor keeps running batches', async () => {
      expect(await check(PREVIOUS)).toBe('ready')
    })
    it('nobody new is activated', async () => {
      expect(await check('0x')).toBe('no_target')
    })
  })

  it('isOnTarget reads the code against the target', async () => {
    ;(networkConfig as any).activationTargetCelo = TARGET
    const run = (code: string) =>
      expectSaga(isOnTarget, WALLET)
        .provide([[matchers.call([client, client.getCode], { address: WALLET }), code]])
        .run()
    expect((await run(designator(TARGET))).returnValue).toBe(true)
    expect((await run(PREVIOUS)).returnValue).toBe(false)
  })
})
