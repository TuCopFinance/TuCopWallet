import { deviceSessionHeaders } from 'src/deviceAttestation/session'
import { signTucopRampRequest } from 'src/tucopramp/client'
import { getKeychainAccounts } from 'src/web3/contracts'
import { Address } from 'viem'

// The delegate relay answers only to a device session of the same wallet
// that signs the authorization; it is opened here if missing.
export async function delegateRelayHeaders(walletAddress: string): Promise<Record<string, string>> {
  const keychainAccounts = await getKeychainAccounts()
  const device = await deviceSessionHeaders({
    auth: { walletAddress: walletAddress as Address, keychainAccounts, sign: signTucopRampRequest },
  })
  return { 'Content-Type': 'application/json', ...device }
}
