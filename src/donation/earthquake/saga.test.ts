import BigNumber from 'bignumber.js'
import { expectSaga } from 'redux-saga-test-plan'
import * as matchers from 'redux-saga-test-plan/matchers'
import { throwError } from 'redux-saga-test-plan/providers'
import { getEarthquakeDonationConfig } from 'src/donation/earthquake/config'
import {
  executeEarthquakeDonation,
  executeEarthquakeDonationSaga,
  getDonationNonce,
  waitForDonationReceipt,
} from 'src/donation/earthquake/saga'
import {
  inFlightAdvance,
  inFlightFail,
  inFlightStart,
} from 'src/lib/useTransactionInFlight/actions'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { feeCurrenciesSelector } from 'src/tokens/selectors'
import { addStandbyTransaction } from 'src/transactions/slice'
import { prepareERC20TransferTransaction } from 'src/viem/prepareTransactions'
import { signAndBroadcast } from 'src/viem/signAndBroadcast'
import { getKeychainAccounts } from 'src/web3/contracts'
import networkConfig from 'src/web3/networkConfig'
import { walletAddressSelector } from 'src/web3/selectors'

jest.mock('src/analytics/AppAnalytics')
jest.mock('src/sentry/captureBusinessError')
jest.mock('src/styles/hapticFeedback')
jest.mock('src/donation/earthquake/config')
jest.mock('src/viem/getLockableWallet', () => ({ __esModule: true, default: () => ({}) }))
jest.mock('src/viem/signAndBroadcast', () => ({ signAndBroadcast: jest.fn() }))
jest.mock('src/viem/prepareTransactions', () => ({
  ...jest.requireActual('src/viem/prepareTransactions'),
  prepareERC20TransferTransaction: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({ getKeychainAccounts: jest.fn() }))

const WALLET = '0x2222222222222222222222222222222222222222'
const DEST = '0x1111111111111111111111111111111111111111'
const HASH = '0xabc0000000000000000000000000000000000000000000000000000000000001'
const copm = {
  tokenId: networkConfig.copmTokenId,
  address: '0xcopm',
  decimals: 18,
  symbol: 'COPm',
}
const possible = {
  type: 'possible',
  transactions: [{ from: WALLET, to: '0xcopm', data: '0x', gas: BigInt(100000) }],
  feeCurrency: { tokenId: networkConfig.copmTokenId },
}
const FLOW = 'donation-test'
const action = executeEarthquakeDonation({ amountWhole: '20000', source: 'card', flowId: FLOW })

const baseProviders = (receipt: unknown): any[] => [
  [matchers.select(walletAddressSelector), WALLET],
  [matchers.select(feeCurrenciesSelector, networkConfig.defaultNetworkId), [copm]],
  [matchers.call.fn(prepareERC20TransferTransaction), possible],
  [matchers.call.fn(getKeychainAccounts), {}],
  [matchers.call.fn(signAndBroadcast), HASH],
  [matchers.call.fn(waitForDonationReceipt), receipt],
  [matchers.call.fn(getDonationNonce), 7],
]

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getEarthquakeDonationConfig).mockReturnValue({
    destinationAddress: DEST,
    matchPercentage: 50,
  } as any)
})

describe('executeEarthquakeDonationSaga', () => {
  it('records progress under the flow id and shows the thank-you screen', async () => {
    await expectSaga(executeEarthquakeDonationSaga, action)
      .provide(baseProviders({ status: 'success' }))
      .put.like({
        action: { type: inFlightStart.type, payload: { flowId: FLOW, flowKind: 'donation' } },
      })
      .put.like({
        action: { type: inFlightAdvance.type, payload: { flowId: FLOW, toStatus: 'submitting' } },
      })
      .put.like({
        action: {
          type: addStandbyTransaction.type,
          payload: { transactionHash: HASH, address: DEST },
        },
      })
      .put(inFlightAdvance({ flowId: FLOW, toStatus: 'succeeded' }))
      .call.fn(getDonationNonce)
      .call.fn(signAndBroadcast)
      .run()
    expect(navigate).toHaveBeenCalledWith(Screens.EarthquakeDonationSuccessScreen, {
      amountWhole: '20000',
      transactionHash: HASH,
      networkId: networkConfig.defaultNetworkId,
    })
  })

  it('a sent donation with no receipt ends pending, never failed', async () => {
    const result = await expectSaga(executeEarthquakeDonationSaga, action)
      .provide(baseProviders(null))
      .put(inFlightAdvance({ flowId: FLOW, toStatus: 'pending-confirmation' }))
      .not.put.like({ action: { type: inFlightFail.type } })
      .run()
    expect(navigate).not.toHaveBeenCalled()
    expect(result.effects).toBeTruthy()
  })

  it('a reverted donation fails', async () => {
    await expectSaga(executeEarthquakeDonationSaga, action)
      .provide(baseProviders({ status: 'reverted' }))
      .put.like({ action: { type: inFlightFail.type, payload: { flowId: FLOW } } })
      .run()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('a broadcast the node never got fails so the user can retry', async () => {
    const providers = baseProviders({ status: 'success' })
    providers[4] = [matchers.call.fn(signAndBroadcast), throwError(new Error('rejected'))]
    await expectSaga(executeEarthquakeDonationSaga, action)
      .provide(providers)
      .put.like({ action: { type: inFlightFail.type, payload: { flowId: FLOW } } })
      .not.put.like({ action: { type: addStandbyTransaction.type } })
      .run()
  })

  it('lowers the amount when the full balance leaves no room for the fee', async () => {
    const providers = baseProviders({ status: 'success' })
    let calls = 0
    providers[2] = {
      call: (effect: any, next: any) => {
        if (effect.fn !== prepareERC20TransferTransaction) return next()
        calls++
        return calls === 1
          ? {
              type: 'need-decrease-spend-amount-for-gas',
              decreasedSpendAmount: new BigNumber(19990),
            }
          : possible
      },
    }
    await expectSaga(executeEarthquakeDonationSaga, action)
      .provide(providers)
      .put(inFlightAdvance({ flowId: FLOW, toStatus: 'succeeded' }))
      .run()
    expect(navigate).toHaveBeenCalledWith(
      Screens.EarthquakeDonationSuccessScreen,
      expect.objectContaining({ amountWhole: '19990' })
    )
  })

  it('fails the flow when there is no wallet', async () => {
    await expectSaga(executeEarthquakeDonationSaga, action)
      .provide([[matchers.select(walletAddressSelector), null]])
      .put.like({ action: { type: inFlightFail.type, payload: { flowId: FLOW } } })
      .run()
  })
})
