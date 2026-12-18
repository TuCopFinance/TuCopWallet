import BigNumber from 'bignumber.js'
import { TOKEN_MIN_AMOUNT } from 'src/config'
import { DOLARES_VIRTUAL_TOKEN_ID } from 'src/dollarsSpend/types'
import { TokenBalance } from 'src/tokens/slice'
import networkConfig from 'src/web3/networkConfig'

export interface SendTokenOptions {
  pesos?: TokenBalance
  gold?: TokenBalance
  // Dollar tokens with balance, in picker order.
  dollars: TokenBalance[]
  // Rows of the "Ver otras monedas" sheet: every known dollar token (zero
  // balance included, USAT only with balance) plus any other token with balance.
  sheet: TokenBalance[]
  // Every token the user can send right now.
  withBalance: TokenBalance[]
  // First dollar token without balance, in the order the sheet suggests a swap.
  firstMissingDollar?: TokenBalance
}

function dollarTokenIds() {
  return [
    networkConfig.usdcTokenId,
    networkConfig.usdtTokenId,
    networkConfig.usdmTokenId,
    networkConfig.usatTokenId,
  ]
}

export function hasSendableBalance(token: TokenBalance) {
  return token.balance.gt(TOKEN_MIN_AMOUNT)
}

export function getSendTokenOptions(allTokens: TokenBalance[]): SendTokenOptions {
  // The virtual Dolares row is not an ERC-20 and can never be sent.
  const tokens = allTokens.filter((token) => token.tokenId !== DOLARES_VIRTUAL_TOKEN_ID)
  const byId = (id: string) => tokens.find((token) => token.tokenId === id)
  const withBalance = tokens.filter(hasSendableBalance)

  const pesosToken = byId(networkConfig.copmTokenId)
  const goldToken = byId(networkConfig.xaut0TokenId)
  const dollarIds = dollarTokenIds()
  const knownDollars = dollarIds
    .map(byId)
    .filter((token): token is TokenBalance => !!token)
    .filter((token) => token.tokenId !== networkConfig.usatTokenId || hasSendableBalance(token))
  const dollars = knownDollars.filter(hasSendableBalance)

  const grouped = new Set([networkConfig.copmTokenId, networkConfig.xaut0TokenId, ...dollarIds])
  const others = withBalance.filter((token) => !grouped.has(token.tokenId))

  const firstMissingDollar = [
    networkConfig.usdcTokenId,
    networkConfig.usdtTokenId,
    networkConfig.usdmTokenId,
  ]
    .map(byId)
    .find((token) => !!token && !hasSendableBalance(token))

  return {
    pesos: pesosToken && hasSendableBalance(pesosToken) ? pesosToken : undefined,
    gold: goldToken && hasSendableBalance(goldToken) ? goldToken : undefined,
    dollars,
    sheet: [...knownDollars, ...others],
    withBalance,
    firstMissingDollar,
  }
}

export function sumUsdValue(tokens: TokenBalance[]): BigNumber {
  return tokens.reduce(
    (sum, token) =>
      sum.plus(token.balance.multipliedBy(token.priceUsd ?? token.lastKnownPriceUsd ?? 0)),
    new BigNumber(0)
  )
}
