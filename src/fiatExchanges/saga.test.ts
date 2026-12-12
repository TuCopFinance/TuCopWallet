import { expectSaga } from 'redux-saga-test-plan'
import { call, select } from 'redux-saga/effects'
import { assignProviderToTxHash } from 'src/fiatExchanges/actions'
import { providerLogosSelector } from 'src/fiatExchanges/reducer'
import { fetchTxHashesToProviderMapping, tagTxsWithProviderInfo } from 'src/fiatExchanges/saga'
import { updateTransactions } from 'src/transactions/slice'
import {
  NetworkId,
  TokenTransaction,
  TokenTransactionTypeV2,
  TransactionStatus,
} from 'src/transactions/types'
import { mockAccount } from 'test/values'

const now = Date.now()
Date.now = jest.fn(() => now)

describe(tagTxsWithProviderInfo, () => {
  const mockAmount = {
    value: '-0.2',
    localAmount: {
      value: '-0.2',
      currencyCode: 'USD',
      exchangeRate: '1',
    },
    tokenId: 'celo-mainnet:0xabc',
  }

  const providerTransferHash = '0x4607df6d11e63bb024cf1001956de7b6bd7adc253146f8412e8b3756752b8353'
  const sentHash = '0x16fbd53c4871f0657f40e1b4515184be04bed8912c6e2abc2cda549e4ad8f852'
  const nonProviderTransferHash =
    '0x28147e5953639687915e9b152173076611cc9e51e8634fad3850374ccc87d7aa'
  const mockProviderAccount = '0x30d5ca2a263e0c0d11e7a668ccf30b38f1482251'

  const mockTransactionDetails = {
    amount: mockAmount,
    timestamp: 1578530602,
    address: mockAccount,
    networkId: NetworkId['celo-mainnet'],
    block: '123',
    fees: [],
    metadata: {},
    status: TransactionStatus.Complete,
  }
  const transactions: TokenTransaction[] = [
    {
      ...mockTransactionDetails,
      type: TokenTransactionTypeV2.Received,
      transactionHash: providerTransferHash,
      timestamp: 1578530538,
      address: mockProviderAccount,
    },
    {
      ...mockTransactionDetails,
      type: TokenTransactionTypeV2.Sent,
      transactionHash: sentHash,
    },
    {
      ...mockTransactionDetails,
      type: TokenTransactionTypeV2.Received,
      transactionHash: nonProviderTransferHash,
      timestamp: 1578530602,
      address: mockAccount,
    },
  ]

  it('assigns specific display info for providers with tx hashes associated with the user', async () => {
    const providerName = 'Provider'
    const mockProviderLogo = 'www.provider.com/logo'
    const mockDisplayInfo = {
      name: providerName,
      icon: mockProviderLogo,
    }

    const mockTxHashesToProvider = { [providerTransferHash]: providerName }
    const mockProviderLogos = { [providerName]: mockProviderLogo }

    await expectSaga(
      tagTxsWithProviderInfo,
      updateTransactions({ networkId: NetworkId['celo-mainnet'], transactions })
    )
      .provide([
        [select(providerLogosSelector), mockProviderLogos],
        [call(fetchTxHashesToProviderMapping), mockTxHashesToProvider],
      ])
      .put(assignProviderToTxHash(providerTransferHash, mockDisplayInfo))
      .run()
  })
})
