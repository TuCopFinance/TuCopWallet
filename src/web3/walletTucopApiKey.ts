import networkConfig from 'src/web3/networkConfig'

export function walletTucopApiKeyHeader(): Record<string, string> {
  const key = networkConfig.walletTucopApiKey
  return key ? { 'x-api-key': key } : {}
}
