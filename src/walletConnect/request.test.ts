import { expectSaga } from 'redux-saga-test-plan'
import { NetworkId } from 'src/transactions/types'
import { ViemWallet } from 'src/viem/getLockableWallet'
import {
  SerializableTransactionRequest,
  getPreparedTransaction,
} from 'src/viem/preparedTransactionSerialization'
import { SupportedActions } from 'src/walletConnect/constants'
import { handleRequest } from 'src/walletConnect/request'
import { getViemWallet } from 'src/web3/contracts'
import { unlockAccount } from 'src/web3/saga'
import { createMockStore } from 'test/utils'
import {
  mockCeloAddress,
  mockCeloTokenId,
  mockCeurAddress,
  mockCeurTokenId,
  mockCusdAddress,
  mockCusdTokenId,
  mockTypedData,
} from 'test/values'
import { celo, mainnet as ethereumMainnet } from 'viem/chains'

jest.mock('src/web3/networkConfig', () => {
  const originalModule = jest.requireActual('src/web3/networkConfig')
  return {
    ...originalModule,
    __esModule: true,
    default: {
      ...originalModule.default,
      defaultNetworkId: 'celo-mainnet',
    },
  }
})

const signTransactionRequest = {
  request: {
    method: SupportedActions.eth_signTransaction,
    params: [{ from: '0xTEST', to: '0xTEST', data: '0x', nonce: 7, gas: '0x5208', value: '0x01' }],
  },
  chainId: 'eip155:42220',
}
const serializableTransactionRequest = signTransactionRequest.request
  .params[0] as SerializableTransactionRequest
const sendTransactionRequest = {
  request: {
    method: SupportedActions.eth_sendTransaction,
    params: [{ from: '0xTEST', to: '0xTEST', data: '0x', nonce: 7, gas: '0x5208', value: '0x01' }],
  },
  chainId: 'eip155:42220',
}
const serializableSendTransactionRequest = sendTransactionRequest.request
  .params[0] as SerializableTransactionRequest
const personalSignRequest = {
  request: {
    method: SupportedActions.personal_sign,
    params: ['Some message', '0xdeadbeef'],
  },
  chainId: 'eip155:42220',
}
const signTypedDataRequest = {
  request: {
    method: SupportedActions.eth_signTypedData,
    params: ['0xdeadbeef', JSON.stringify(mockTypedData)],
  },
  chainId: 'eip155:42220',
}
const signTypedDataV4Request = {
  request: {
    method: SupportedActions.eth_signTypedData_v4,
    params: ['0xdeadbeef', JSON.stringify(mockTypedData)],
  },
  chainId: 'eip155:42220',
}

const state = createMockStore({
  web3: { account: '0xWALLET' },
  tokens: {
    tokenBalances: {
      [mockCusdTokenId]: {
        balance: '00',
        priceUsd: '1',
        symbol: 'cUSD',
        address: mockCusdAddress,
        tokenId: mockCusdTokenId,
        networkId: NetworkId['celo-mainnet'],
        isFeeCurrency: true,
        priceFetchedAt: Date.now(),
      },
      [mockCeurTokenId]: {
        balance: '0',
        priceUsd: '1.2',
        symbol: 'cEUR',
        address: mockCeurAddress,
        tokenId: mockCeurTokenId,
        networkId: NetworkId['celo-mainnet'],
        isFeeCurrency: true,
        priceFetchedAt: Date.now(),
      },
      [mockCeloTokenId]: {
        balance: '5',
        priceUsd: '3.5',
        symbol: 'CELO',
        address: mockCeloAddress,
        tokenId: mockCeloTokenId,
        networkId: NetworkId['celo-mainnet'],
        isFeeCurrency: true,
        priceFetchedAt: Date.now(),
      },
    },
  },
}).getState()

describe(handleRequest, () => {
  let viemWallet: Partial<ViemWallet>

  beforeAll(function* () {
    viemWallet = yield* getViemWallet(celo)
  })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('chooses the correct wallet for the request', async () => {
    await expectSaga(handleRequest, { ...personalSignRequest, chainId: 'eip155:1' })
      .withState(state)
      .call(getViemWallet, ethereumMainnet)
      .not.call(getViemWallet, celo)
      .run()

    await expectSaga(handleRequest, { ...personalSignRequest, chainId: 'eip155:42220' })
      .withState(state)
      .call(getViemWallet, celo)
      .not.call(getViemWallet, ethereumMainnet)
      .run()
  })

  it('supports personal_sign, including for an unsupported chain', async () => {
    await expectSaga(handleRequest, personalSignRequest)
      .withState(state)
      .call([viemWallet, 'signMessage'], { message: { raw: 'Some message' } })
      .run()

    await expectSaga(handleRequest, { ...personalSignRequest, chainId: 'eip155:unsupported' })
      .withState(state)
      .call([viemWallet, 'signMessage'], { message: { raw: 'Some message' } })
      .run()
  })

  it('supports eth_signTypedData', async () => {
    await expectSaga(handleRequest, signTypedDataRequest)
      .withState(state)
      .call([viemWallet, 'signTypedData'], mockTypedData)
      .run()
  })

  it('refuses typed data for an EntryPoint and raw eth_sign', async () => {
    const userOp = {
      ...mockTypedData,
      domain: { ...mockTypedData.domain, name: 'ERC4337', verifyingContract: undefined },
    }
    await expect(
      expectSaga(handleRequest, {
        request: {
          method: SupportedActions.eth_signTypedData_v4,
          params: ['0xdeadbeef', JSON.stringify(userOp)],
        },
        chainId: 'eip155:42220',
      })
        .withState(state)
        .run()
    ).rejects.toThrow('refused signing request: entry_point_typed_data')
    await expect(
      expectSaga(handleRequest, {
        request: { method: SupportedActions.eth_sign, params: ['0xwallet', '0xdeadbeef'] },
        chainId: 'eip155:42220',
      })
        .withState(state)
        .run()
    ).rejects.toThrow('refused signing request: eth_sign_refused')
  })

  it('refuses a dapp transaction to the wallet itself', async () => {
    const selfCall = { from: '0xwallet', to: '0xWALLET', data: '0x34fcd5be' }
    await expect(
      expectSaga(
        handleRequest,
        {
          request: { method: SupportedActions.eth_sendTransaction, params: [selfCall] },
          chainId: 'eip155:42220',
        },
        selfCall as any
      )
        .withState(state)
        .run()
    ).rejects.toThrow('refused signing request: self_call_refused')
  })

  it('supports eth_signTypedData_v4', async () => {
    await expectSaga(handleRequest, signTypedDataV4Request)
      .withState(state)
      .call([viemWallet, 'signTypedData'], mockTypedData)
      .run()
  })

  it('supports eth_signTransaction for supported chain', async () => {
    await expectSaga(handleRequest, signTransactionRequest, serializableTransactionRequest)
      .withState(state)
      .call(unlockAccount, '0xwallet')
      .call([viemWallet, 'signTransaction'], getPreparedTransaction(serializableTransactionRequest))
      .run()
  })

  it('throws for a eth_signTransaction request on unsupported chain', async () => {
    await expect(
      async () =>
        await expectSaga(
          handleRequest,
          { ...signTransactionRequest, chainId: 'eip155:unsupported' },
          serializableTransactionRequest
        )
          .withState(state)
          .run()
    ).rejects.toThrow('unsupported network')
    expect(viemWallet.signTransaction).not.toHaveBeenCalled()
  })

  it('supports eth_sendTransaction for supported chain', async () => {
    await expectSaga(handleRequest, sendTransactionRequest, serializableSendTransactionRequest)
      .withState(state)
      .call(unlockAccount, '0xwallet')
      .call(
        [viemWallet, 'sendTransaction'],
        getPreparedTransaction(serializableSendTransactionRequest)
      )
      .run()
  })

  it('throws for a eth_sendTransaction request on unsupported chain', async () => {
    await expect(
      async () =>
        await expectSaga(
          handleRequest,
          { ...sendTransactionRequest, chainId: 'eip155:unsupported' },
          serializableSendTransactionRequest
        )
          .withState(state)
          .run()
    ).rejects.toThrow('unsupported network')
    expect(viemWallet.sendTransaction).not.toHaveBeenCalled()
  })
})
