import { SupportedActions } from 'src/walletConnect/constants'

// EntryPoint v0.9 and v0.8. A delegated wallet runs Simple7702Account, which
// accepts any UserOperation signed by the account's key: a dapp that got such
// a signature could move everything in the wallet.
const ENTRY_POINTS = [
  '0x433709009B8330FDa32311DF1C2AFA402eD8D009',
  '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108',
].map((address) => address.toLowerCase())

function typedDataDomain(raw: unknown): { name?: unknown; verifyingContract?: unknown } | null {
  try {
    const typedData = typeof raw === 'string' ? JSON.parse(raw) : raw
    const domain = typedData?.domain
    return domain && typeof domain === 'object' ? domain : null
  } catch {
    return null
  }
}

function transactionTo(params: unknown): string | null {
  const tx = Array.isArray(params) ? params[0] : undefined
  const to = tx && typeof tx === 'object' ? (tx as { to?: unknown }).to : undefined
  return typeof to === 'string' ? to.toLowerCase() : null
}

// Why a dapp's signing request is refused, or null when it may go ahead.
// eth_sign signs a raw hash, which can be a UserOperation hash. A transaction
// to the wallet itself runs the delegated code (executeBatch / execute) and
// can move anything while the request screen shows "your address, 0".
export function refusedSignRequest(
  method: string,
  params: unknown,
  walletAddress?: string | null
): string | null {
  if (method === SupportedActions.eth_sign) return 'eth_sign_refused'
  if (
    method === SupportedActions.eth_sendTransaction ||
    method === SupportedActions.eth_signTransaction
  ) {
    const to = transactionTo(params)
    if (!walletAddress || to === null) return null
    return to === walletAddress.toLowerCase() ? 'self_call_refused' : null
  }
  if (
    method !== SupportedActions.eth_signTypedData &&
    method !== SupportedActions.eth_signTypedData_v4
  ) {
    return null
  }
  const domain = typedDataDomain(Array.isArray(params) ? params[1] : undefined)
  if (!domain) return null
  if (typeof domain.name === 'string' && domain.name.trim().toUpperCase() === 'ERC4337') {
    return 'entry_point_typed_data'
  }
  if (
    typeof domain.verifyingContract === 'string' &&
    ENTRY_POINTS.includes(domain.verifyingContract.toLowerCase())
  ) {
    return 'entry_point_typed_data'
  }
  return null
}
