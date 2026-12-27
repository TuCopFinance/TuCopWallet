import { receivedFromReceipt } from 'src/swap/twoStep/receipt'
import { Address, encodeAbiParameters, encodeEventTopics, erc20Abi } from 'viem'

const USDT: Address = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e'
const OTHER: Address = '0x765DE816845861e75A25fCA122bb6898B8B1282a'
const WALLET: Address = '0x00000000000000000000000000000000000000aa'
const ROUTER: Address = '0x00000000000000000000000000000000000000bb'

const transfer = (token: Address, from: Address, to: Address, value: bigint) => ({
  address: token,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  blockHash: '0x01',
  blockNumber: BigInt(1),
  logIndex: 0,
  transactionHash: '0x02',
  transactionIndex: 0,
  removed: false,
})

const receipt = (logs: any[], status: 'success' | 'reverted' = 'success') =>
  ({ status, logs }) as any

describe('receivedFromReceipt', () => {
  it('sums only the USDT transfers to the wallet', () => {
    const logs = [
      transfer(USDT, ROUTER, WALLET, BigInt(9_900_000)),
      transfer(USDT, ROUTER, WALLET, BigInt(50_000)),
      transfer(USDT, WALLET, ROUTER, BigInt(1_000)),
      transfer(OTHER, ROUTER, WALLET, BigInt(7)),
    ]
    expect(receivedFromReceipt(receipt(logs), USDT, WALLET)).toBe(BigInt(9_950_000))
  })

  it('matches addresses in any case', () => {
    const logs = [transfer(USDT, ROUTER, WALLET, BigInt(5))]
    expect(
      receivedFromReceipt(
        receipt(logs),
        USDT.toLowerCase() as Address,
        WALLET.toUpperCase() as Address
      )
    ).toBe(BigInt(5))
  })

  it('counts nothing on a reverted receipt or unreadable logs', () => {
    expect(
      receivedFromReceipt(
        receipt([transfer(USDT, ROUTER, WALLET, BigInt(5))], 'reverted'),
        USDT,
        WALLET
      )
    ).toBe(BigInt(0))
    const broken = { ...transfer(USDT, ROUTER, WALLET, BigInt(5)), data: '0x' }
    expect(receivedFromReceipt(receipt([broken]), USDT, WALLET)).toBe(BigInt(0))
    expect(receivedFromReceipt(receipt([]), USDT, WALLET)).toBe(BigInt(0))
  })
})
