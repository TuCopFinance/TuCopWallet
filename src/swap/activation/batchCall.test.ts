import { BATCH_EXECUTOR_ABI } from 'src/dollarsSpend/batchExecutorAbi'
import {
  decodeBatchError,
  encodeWalletBatch,
  revertDataOf,
  SIMPLE_7702_ACCOUNT_ABI,
} from 'src/swap/activation/batchCall'
import { decodeFunctionData, encodeErrorResult, Hex } from 'viem'

const calls = [
  {
    target: '0x0000000000000000000000000000000000000011' as const,
    value: BigInt(0),
    data: '0x01' as Hex,
  },
  {
    target: '0x0000000000000000000000000000000000000022' as const,
    value: BigInt(5),
    data: '0x' as Hex,
  },
]

describe('encodeWalletBatch', () => {
  it('uses executeBatch for a wallet on Simple7702Account', () => {
    const decoded = decodeFunctionData({
      abi: SIMPLE_7702_ACCOUNT_ABI,
      data: encodeWalletBatch('target', calls),
    })
    expect(decoded.functionName).toBe('executeBatch')
    expect(decoded.args[0]).toEqual(calls)
  })

  it('keeps execute for a wallet on our previous executor', () => {
    const decoded = decodeFunctionData({
      abi: BATCH_EXECUTOR_ABI,
      data: encodeWalletBatch('previous', calls),
    })
    expect(decoded.functionName).toBe('execute')
    expect(decoded.args[0]).toEqual(calls)
  })
})

describe('decodeBatchError', () => {
  const executeError = encodeErrorResult({
    abi: SIMPLE_7702_ACCOUNT_ABI,
    errorName: 'ExecuteError',
    args: [BigInt(2), '0x08c379a0'],
  })

  it('tells which call failed and why', () => {
    expect(decodeBatchError(executeError)).toEqual({ index: 2, reason: '0x08c379a0' })
  })

  it('is null for other or missing revert data', () => {
    expect(decodeBatchError(undefined)).toBeNull()
    expect(decodeBatchError('0x')).toBeNull()
    expect(decodeBatchError('0x08c379a00000')).toBeNull()
  })

  it('finds the revert data nested in a viem error', () => {
    const err = { message: 'reverted', cause: { cause: { data: executeError } } }
    expect(decodeBatchError(revertDataOf(err))).toEqual({ index: 2, reason: '0x08c379a0' })
    expect(revertDataOf({ cause: { data: { data: executeError } } })).toBe(executeError)
    expect(revertDataOf(new Error('timeout'))).toBeUndefined()
  })
})
