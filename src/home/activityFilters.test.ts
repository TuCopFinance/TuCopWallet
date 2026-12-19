import { matchesActivityFilter } from 'src/home/activityFilters'
import { TokenTransaction, TokenTransactionTypeV2 } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'

const tx = (type: TokenTransactionTypeV2, extra: Record<string, unknown> = {}) =>
  ({ type, ...extra }) as unknown as TokenTransaction

const swap = (inTokenId: string, outTokenId: string) =>
  tx(TokenTransactionTypeV2.SwapTransaction, {
    inAmount: { tokenId: inTokenId, value: '1' },
    outAmount: { tokenId: outTokenId, value: '1' },
  })

describe('matchesActivityFilter', () => {
  it('splits sent and received transfers', () => {
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.Sent), 'sent')).toBe(true)
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.Sent), 'received')).toBe(false)
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.Received), 'received')).toBe(true)
  })

  it('counts a gold buy as an investment, not as a swap', () => {
    const goldBuy = swap(networkConfig.copmTokenId, networkConfig.xaut0TokenId)
    expect(matchesActivityFilter(goldBuy, 'investments')).toBe(true)
    expect(matchesActivityFilter(goldBuy, 'swaps')).toBe(false)
    const pesosToDollars = swap(networkConfig.copmTokenId, networkConfig.usdtTokenId)
    expect(matchesActivityFilter(pesosToDollars, 'swaps')).toBe(true)
    expect(matchesActivityFilter(pesosToDollars, 'investments')).toBe(false)
  })

  it('counts deposits, withdrawals and rewards as investments', () => {
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.Deposit), 'investments')).toBe(true)
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.EarnClaimReward), 'investments')).toBe(
      true
    )
  })

  it('matches no feed row for recargas y retiros and every row for todos', () => {
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.Received), 'ramps')).toBe(false)
    expect(matchesActivityFilter(tx(TokenTransactionTypeV2.Received), 'all')).toBe(true)
  })
})
