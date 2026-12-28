import { BATCH_EXECUTOR_ABI } from 'src/dollarsSpend/batchExecutorAbi'
import { WalletCode, walletCodeKind } from 'src/swap/activation/eligibility'
import { Network } from 'src/transactions/types'
import { publicClient } from 'src/viem'
import { Address, decodeErrorResult, encodeFunctionData, Hex } from 'viem'

// eth-infinitism Simple7702Account (EntryPoint v0.9) batch entry point.
export const SIMPLE_7702_ACCOUNT_ABI = [
  {
    type: 'function',
    name: 'executeBatch',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'calls',
        type: 'tuple[]',
        components: [
          { name: 'target', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'data', type: 'bytes' },
        ],
      },
    ],
    outputs: [],
  },
  {
    type: 'error',
    name: 'ExecuteError',
    inputs: [
      { name: 'index', type: 'uint256' },
      { name: 'error', type: 'bytes' },
    ],
  },
] as const

export interface BatchCall {
  target: Address
  value: bigint
  data: Hex
}

// The self-call that runs the calls in one transaction. Wallets still on our
// previous executor keep execute(Call[]) until they move to the target.
export function encodeWalletBatch(kind: WalletCode, calls: BatchCall[]): Hex {
  if (kind === 'target') {
    return encodeFunctionData({
      abi: SIMPLE_7702_ACCOUNT_ABI,
      functionName: 'executeBatch',
      args: [calls],
    })
  }
  return encodeFunctionData({ abi: BATCH_EXECUTOR_ABI, functionName: 'execute', args: [calls] })
}

export async function readWalletCodeKind(address: Address, network = Network.Celo) {
  return walletCodeKind(await publicClient[network].getCode({ address }))
}

// Which call of a Simple7702Account batch failed. A batch of one bubbles the
// inner revert as is, so it never decodes here.
export function decodeBatchError(data: Hex | undefined): { index: number; reason: Hex } | null {
  if (!data || data.length < 10) return null
  try {
    const decoded = decodeErrorResult({ abi: SIMPLE_7702_ACCOUNT_ABI, data })
    if (decoded.errorName !== 'ExecuteError') return null
    const [index, reason] = decoded.args
    return { index: Number(index), reason }
  } catch {
    return null
  }
}

// The revert data inside a viem call error, wherever viem nested it.
export function revertDataOf(err: unknown): Hex | undefined {
  let current: unknown = err
  for (let depth = 0; current && depth < 6; depth++) {
    const data = (current as { data?: unknown }).data
    if (typeof data === 'string' && data.startsWith('0x')) return data as Hex
    if (data && typeof (data as { data?: unknown }).data === 'string') {
      const inner = (data as { data: string }).data
      if (inner.startsWith('0x')) return inner as Hex
    }
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}
