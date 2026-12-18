import BigNumber from 'bignumber.js'
import { RecipientType } from 'src/recipients/recipient'
import {
  recipientRemoved,
  recipientSaved,
  sendPayment,
  sendPaymentFailure,
  sendPaymentSuccess,
} from 'src/send/actions'
import { MAX_LAST_SENT_ENTRIES, sendReducer } from 'src/send/reducers'
import { mockAccount2, mockAccount3 } from 'test/values'

const recipient = { address: mockAccount2, recipientType: RecipientType.Address }

function initial() {
  return sendReducer(undefined, { type: 'INIT' } as any)
}

describe('send reducer', () => {
  it('writes recents and the last send only after a successful send', () => {
    let state = sendReducer(
      initial(),
      sendPayment(new BigNumber(5), 'token-id', null, recipient, false, {} as any)
    )
    expect(state.recentRecipients).toEqual([])
    state = sendReducer(state, sendPaymentFailure())
    expect(state.recentRecipients).toEqual([])

    jest.spyOn(Date, 'now').mockReturnValue(1000)
    state = sendReducer(
      state,
      sendPaymentSuccess({ amount: new BigNumber(5), tokenId: 'token-id', recipient })
    )
    expect(state.recentRecipients).toEqual([recipient])
    expect(state.lastSentByAddress).toEqual({
      [mockAccount2.toLowerCase()]: { tokenId: 'token-id', amount: '5', timestamp: 1000 },
    })
  })

  it('keeps one recent per address whatever the letter case', () => {
    const checksummed = { address: mockAccount2, recipientType: RecipientType.Address }
    const lower = { address: mockAccount2.toLowerCase(), recipientType: RecipientType.Address }
    let state = sendReducer(
      initial(),
      sendPaymentSuccess({ amount: new BigNumber(1), tokenId: 'token-id', recipient: checksummed })
    )
    state = sendReducer(
      state,
      sendPaymentSuccess({ amount: new BigNumber(2), tokenId: 'token-id', recipient: lower })
    )
    expect(state.recentRecipients).toEqual([lower])
  })

  it('drops last-send lines for addresses no longer listed', () => {
    const state = {
      ...initial(),
      lastSentByAddress: {
        '0xgone': { tokenId: 'a', amount: '1', timestamp: 1 },
      },
    }
    const next = sendReducer(
      state,
      sendPaymentSuccess({ amount: new BigNumber(2), tokenId: 'b', recipient })
    )
    expect(Object.keys(next.lastSentByAddress)).toEqual([mockAccount2.toLowerCase()])
  })

  it('keeps at most MAX_LAST_SENT_ENTRIES last-send lines, newest first', () => {
    const addresses = Array.from(
      { length: MAX_LAST_SENT_ENTRIES + 5 },
      (_, i) => `0x${i.toString(16).padStart(40, '0')}`
    )
    const state = {
      ...initial(),
      savedRecipients: addresses.map((address, i) => ({ address, name: `n${i}`, savedAt: i })),
      lastSentByAddress: Object.fromEntries(
        addresses.map((address, i) => [address, { tokenId: 't', amount: '1', timestamp: i }])
      ),
    }
    jest.spyOn(Date, 'now').mockReturnValue(10_000)
    const next = sendReducer(
      state,
      sendPaymentSuccess({ amount: new BigNumber(1), tokenId: 't', recipient })
    )
    const keys = Object.keys(next.lastSentByAddress)
    expect(keys).toHaveLength(MAX_LAST_SENT_ENTRIES)
    expect(keys).toContain(mockAccount2.toLowerCase())
    expect(keys).not.toContain(addresses[0])
  })

  it('saves, renames and removes names by lower case address', () => {
    let state = sendReducer(initial(), recipientSaved(mockAccount2, '  Mama  '))
    expect(state.savedRecipients).toEqual([
      { address: mockAccount2.toLowerCase(), name: 'Mama', savedAt: expect.any(Number) },
    ])
    const savedAt = state.savedRecipients[0].savedAt
    state = sendReducer(state, recipientSaved(mockAccount2.toLowerCase(), 'Mamá'))
    expect(state.savedRecipients).toEqual([
      { address: mockAccount2.toLowerCase(), name: 'Mamá', savedAt },
    ])
    state = sendReducer(state, recipientSaved(mockAccount3, '   '))
    expect(state.savedRecipients).toHaveLength(1)
    state = sendReducer(state, recipientRemoved(mockAccount2))
    expect(state.savedRecipients).toEqual([])
  })
})
