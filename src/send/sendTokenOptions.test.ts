import BigNumber from 'bignumber.js'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { getSendTokenOptions, sumUsdValue } from 'src/send/sendTokenOptions'
import { TokenBalance } from 'src/tokens/slice'
import { NetworkId } from 'src/transactions/types'
import networkConfig from 'src/web3/networkConfig'

function token(tokenId: string, symbol: string, balance: number, priceUsd = 1): TokenBalance {
  return {
    tokenId,
    symbol,
    name: symbol,
    address: tokenId.split(':')[1] ?? null,
    networkId: NetworkId['celo-mainnet'],
    decimals: 18,
    balance: new BigNumber(balance),
    priceUsd: new BigNumber(priceUsd),
    lastKnownPriceUsd: new BigNumber(priceUsd),
    priceFetchedAt: Date.now(),
  } as TokenBalance
}

const pesos = (b: number) => token(networkConfig.copmTokenId, 'COPm', b, 0.00025)
const usdc = (b: number) => token(networkConfig.usdcTokenId, 'USDC', b)
const usdt = (b: number) => token(networkConfig.usdtTokenId, 'USDT', b)
const usdm = (b: number) => token(networkConfig.usdmTokenId, 'USDm', b)
const usat = (b: number) => token(networkConfig.usatTokenId, 'USAT', b)
const gold = (b: number) => token(networkConfig.xaut0TokenId, 'XAUt0', b, 4000)
const celo = (b: number) => token('celo-mainnet:native', 'CELO', b, 0.5)

describe('getSendTokenOptions', () => {
  it('groups pesos, dollars with balance, gold and other tokens', () => {
    const options = getSendTokenOptions([
      pesos(1000),
      usdc(10),
      usdt(0),
      usdm(5),
      usat(0),
      gold(0.01),
      celo(2),
    ])
    expect(options.pesos?.symbol).toBe('COPm')
    expect(options.gold?.symbol).toBe('XAUt0')
    expect(options.dollars.map((t) => t.symbol)).toEqual(['USDC', 'USDm'])
    expect(options.sheet.map((t) => t.symbol)).toEqual(['USDC', 'USDT', 'USDm', 'CELO'])
    expect(options.withBalance.map((t) => t.symbol)).toEqual([
      'COPm',
      'USDC',
      'USDm',
      'XAUt0',
      'CELO',
    ])
    expect(options.firstMissingDollar?.symbol).toBe('USDT')
  })

  it('leaves out zero balance pesos and gold, and USAT without balance', () => {
    const options = getSendTokenOptions([pesos(0), usdc(1), gold(0), usat(0)])
    expect(options.pesos).toBeUndefined()
    expect(options.gold).toBeUndefined()
    expect(options.sheet.map((t) => t.symbol)).toEqual(['USDC'])
    expect(options.withBalance).toHaveLength(1)
  })

  it('never offers the virtual Dolares token', () => {
    const virtual = token(DOLARES_VIRTUAL_TOKEN_ID, 'Dolares', 50)
    const options = getSendTokenOptions([virtual, usdc(3)])
    expect(options.withBalance.map((t) => t.tokenId)).toEqual([networkConfig.usdcTokenId])
    expect(options.sheet.map((t) => t.tokenId)).not.toContain(DOLARES_VIRTUAL_TOKEN_ID)
  })

  it('has no missing dollar notice when every dollar token has balance', () => {
    expect(getSendTokenOptions([usdc(1), usdt(1), usdm(1)]).firstMissingDollar).toBeUndefined()
  })

  it('sums dollar values in USD', () => {
    expect(sumUsdValue([usdc(10), usdm(5.5)]).toNumber()).toBe(15.5)
  })
})
