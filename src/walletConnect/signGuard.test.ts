import { SupportedActions } from 'src/walletConnect/constants'
import { refusedSignRequest } from 'src/walletConnect/signGuard'

const typedData = (domain: Record<string, unknown>) =>
  JSON.stringify({ domain, types: {}, primaryType: 'X', message: {} })

describe('refusedSignRequest', () => {
  it('refuses raw eth_sign', () => {
    expect(refusedSignRequest(SupportedActions.eth_sign, ['0xwallet', '0xhash'])).toBe(
      'eth_sign_refused'
    )
  })

  it('refuses typed data named ERC4337 or verified by an EntryPoint', () => {
    for (const method of [
      SupportedActions.eth_signTypedData,
      SupportedActions.eth_signTypedData_v4,
    ]) {
      expect(refusedSignRequest(method, ['0xwallet', typedData({ name: 'ERC4337' })])).toBe(
        'entry_point_typed_data'
      )
      expect(
        refusedSignRequest(method, [
          '0xwallet',
          typedData({ verifyingContract: '0x433709009b8330fda32311df1c2afa402ed8d009' }),
        ])
      ).toBe('entry_point_typed_data')
      expect(
        refusedSignRequest(method, [
          '0xwallet',
          { domain: { verifyingContract: '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108' } },
        ])
      ).toBe('entry_point_typed_data')
    }
  })

  it('refuses a dapp transaction to the wallet itself', () => {
    const wallet = '0x00000000000000000000000000000000000000Ab'
    for (const method of [
      SupportedActions.eth_sendTransaction,
      SupportedActions.eth_signTransaction,
    ]) {
      expect(
        refusedSignRequest(method, [{ to: wallet.toLowerCase(), data: '0x34fcd5be' }], wallet)
      ).toBe('self_call_refused')
      expect(
        refusedSignRequest(method, [{ to: '0x00000000000000000000000000000000000000cd' }], wallet)
      ).toBeNull()
    }
  })

  it('lets other typed data, personal_sign and transactions through', () => {
    expect(
      refusedSignRequest(SupportedActions.eth_signTypedData_v4, [
        '0xwallet',
        typedData({
          name: 'Permit2',
          verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
        }),
      ])
    ).toBeNull()
    expect(
      refusedSignRequest(SupportedActions.eth_signTypedData, ['0xwallet', 'not json'])
    ).toBeNull()
    expect(refusedSignRequest(SupportedActions.personal_sign, ['0xmessage'])).toBeNull()
    expect(refusedSignRequest(SupportedActions.eth_sendTransaction, [{}])).toBeNull()
  })
})
