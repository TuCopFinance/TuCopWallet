import { expectSaga } from 'redux-saga-test-plan'
import { checkActivation, isOnTarget } from 'src/swap/activation/check'
import { signAndRelayDelegation } from 'src/swap/activation/delegateRelay'
import { fetchWithTimeout } from 'src/utils/fetchWithTimeout'
import { getViemWallet } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { getConnectedUnlockedAccount } from 'src/web3/saga'
import { delegateRelayHeaders } from 'src/wri/relayHeaders'

jest.mock('src/swap/activation/check', () => ({
  checkActivation: jest.fn(),
  isOnTarget: jest.fn(),
}))
jest.mock('src/utils/fetchWithTimeout', () => ({ fetchWithTimeout: jest.fn() }))
jest.mock('src/web3/contracts', () => ({ getViemWallet: jest.fn() }))
jest.mock('src/web3/saga', () => ({ getConnectedUnlockedAccount: jest.fn() }))
jest.mock('src/wri/relayHeaders', () => ({ delegateRelayHeaders: jest.fn() }))

const WALLET = '0x0000000000000000000000000000000000007e57'
const R = `0x${'1'.repeat(64)}`
const S = `0x${'2'.repeat(64)}`
const HEADERS = { 'Content-Type': 'application/json' }

const mockWallet = () => ({
  account: { address: WALLET },
  signAuthorization: jest.fn().mockResolvedValue({
    chainId: 42220,
    nonce: 7,
    yParity: 1,
    r: R,
    s: S,
  }),
})

const response = (status: number, body: unknown = {}) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response

function run(
  wallet: ReturnType<typeof mockWallet> | { account: undefined },
  relay: Response | Error,
  { check = 'activate', onTarget = false } = {}
) {
  jest.mocked(checkActivation).mockReturnValue(check as any)
  jest.mocked(getViemWallet).mockReturnValue(wallet as any)
  jest.mocked(getConnectedUnlockedAccount).mockReturnValue(WALLET as any)
  jest.mocked(delegateRelayHeaders).mockReturnValue(HEADERS as any)
  if (relay instanceof Error) jest.mocked(fetchWithTimeout).mockRejectedValue(relay)
  else jest.mocked(fetchWithTimeout).mockResolvedValue(relay)
  jest.mocked(isOnTarget).mockReturnValue(onTarget as any)
  return expectSaga(signAndRelayDelegation, WALLET).run()
}

describe('signAndRelayDelegation', () => {
  const original = networkConfig.activationTargetCelo
  beforeEach(() => {
    jest.clearAllMocks()
    ;(networkConfig as any).activationTargetCelo = networkConfig.simple7702AccountCelo
  })
  afterEach(() => {
    ;(networkConfig as any).activationTargetCelo = original
  })

  it('does nothing without an approved target', async () => {
    ;(networkConfig as any).activationTargetCelo = null
    const wallet = mockWallet()
    const { returnValue } = await run(wallet, response(200, { status: 'delegated' }))
    expect(returnValue).toBe(false)
    expect(wallet.signAuthorization).not.toHaveBeenCalled()
    expect(fetchWithTimeout).not.toHaveBeenCalled()
  })

  it('is done for a wallet already on the target, and signs nothing', async () => {
    const wallet = mockWallet()
    const { returnValue } = await run(wallet, response(200), { check: 'ready' })
    expect(returnValue).toBe(true)
    expect(wallet.signAuthorization).not.toHaveBeenCalled()
  })

  it.each(['no_target', 'other_code', 'wallet_connect', 'pending_tx'])(
    'never signs when the check says %s',
    async (check) => {
      const wallet = mockWallet()
      const { returnValue } = await run(wallet, response(200), { check })
      expect(returnValue).toBe(false)
      expect(wallet.signAuthorization).not.toHaveBeenCalled()
    }
  )

  it('signs for the target and sends the authorization in hex to the relay', async () => {
    const wallet = mockWallet()
    const { returnValue } = await run(wallet, response(200, { status: 'delegated' }))
    expect(returnValue).toBe(true)
    expect(wallet.signAuthorization).toHaveBeenCalledWith({
      account: wallet.account,
      contractAddress: networkConfig.simple7702AccountCelo,
    })
    const [url, init] = jest.mocked(fetchWithTimeout).mock.calls[0]
    expect(url).toBe(networkConfig.wriDelegateRelayUrl)
    expect(init).toEqual(expect.objectContaining({ method: 'POST', headers: HEADERS }))
    expect(JSON.parse(init!.body as string)).toEqual({
      userAddress: WALLET,
      signedAuthorization: {
        chainId: '0xa4ec',
        address: networkConfig.simple7702AccountCelo,
        nonce: '0x7',
        yParity: '0x1',
        r: R,
        s: S,
      },
    })
  })

  it('accepts already_delegated', async () => {
    const { returnValue } = await run(mockWallet(), response(200, { status: 'already_delegated' }))
    expect(returnValue).toBe(true)
  })

  it('checks the chain after an unexpected 200 body', async () => {
    const { returnValue } = await run(mockWallet(), response(200, { status: 'queued' }), {
      onTarget: true,
    })
    expect(returnValue).toBe(true)
    expect(isOnTarget).toHaveBeenCalledWith(WALLET)
  })

  it('checks the chain after a 502, since the relay tx may have mined', async () => {
    const { returnValue } = await run(mockWallet(), response(502), { onTarget: true })
    expect(returnValue).toBe(true)
  })

  it.each([400, 429, 500, 503])('fails on %s without checking the chain', async (status) => {
    const { returnValue } = await run(mockWallet(), response(status), { onTarget: true })
    expect(returnValue).toBe(false)
    expect(isOnTarget).not.toHaveBeenCalled()
  })

  it('checks the chain when the request timed out after it left', async () => {
    const { returnValue } = await run(mockWallet(), new Error('timeout'), { onTarget: true })
    expect(returnValue).toBe(true)
  })

  it('fails without a signing account and sends nothing', async () => {
    const { returnValue } = await run({ account: undefined }, response(200))
    expect(returnValue).toBe(false)
    expect(fetchWithTimeout).not.toHaveBeenCalled()
  })
})
