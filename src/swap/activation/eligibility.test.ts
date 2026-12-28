import { getFeatureGate } from 'src/statsig'
import {
  canOfferActivation,
  walletCodeKind,
  walletConnectBlocksActivation,
} from 'src/swap/activation/eligibility'
import networkConfig from 'src/web3/networkConfig'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')

const TARGET = '0xa46cc63eBF4Bd77888AA327837d20b23A63a56B5'
const designator = (address: string) => `0xef0100${address.slice(2).toLowerCase()}`
const DAY = 24 * 60 * 60 * 1000

const state = (walletConnect: Record<string, unknown> = {}) =>
  createMockStore({
    walletConnect: { sessions: [], pendingSessions: [], pendingActions: [], ...walletConnect },
  } as any).getState()

describe('activation eligibility', () => {
  const original = networkConfig.activationTargetCelo
  afterEach(() => {
    ;(networkConfig as any).activationTargetCelo = original
  })

  it('never offers activation without an approved target, gate or not', () => {
    ;(networkConfig as any).activationTargetCelo = null
    jest.mocked(getFeatureGate).mockReturnValue(true)
    expect(canOfferActivation(state())).toBe(false)
  })

  it('offers it with a target and the gate on, and never with the gate off', () => {
    ;(networkConfig as any).activationTargetCelo = TARGET
    jest.mocked(getFeatureGate).mockReturnValue(true)
    expect(canOfferActivation(state())).toBe(true)
    jest.mocked(getFeatureGate).mockReturnValue(false)
    expect(canOfferActivation(state())).toBe(false)
  })

  it('blocks a wallet with WalletConnect sessions or used in the last 30 days', () => {
    const now = Date.now()
    expect(walletConnectBlocksActivation(state({ sessions: [{}] }), now)).toBe(true)
    expect(walletConnectBlocksActivation(state({ pendingSessions: [{}] }), now)).toBe(true)
    expect(walletConnectBlocksActivation(state({ lastUsedAt: now - 29 * DAY }), now)).toBe(true)
    expect(walletConnectBlocksActivation(state({ lastUsedAt: now - 31 * DAY }), now)).toBe(false)
    expect(walletConnectBlocksActivation(state(), now)).toBe(false)
  })

  it('tells the target, our previous executor and any other code apart', () => {
    ;(networkConfig as any).activationTargetCelo = TARGET
    expect(walletCodeKind('0x')).toBe('none')
    expect(walletCodeKind(undefined)).toBe('none')
    expect(walletCodeKind(designator(TARGET))).toBe('target')
    expect(walletCodeKind(designator(networkConfig.batchExecutorAddressCelo))).toBe('previous')
    expect(walletCodeKind(designator('0x2222222222222222222222222222222222222222'))).toBe('other')
  })

  it('reads a wallet on Simple7702Account as the target while no activation is approved', () => {
    ;(networkConfig as any).activationTargetCelo = null
    expect(walletCodeKind(designator(networkConfig.simple7702AccountCelo))).toBe('target')
    expect(walletCodeKind(designator(networkConfig.batchExecutorAddressCelo))).toBe('previous')
  })
})
