import { fireEvent, render, waitFor } from '@testing-library/react-native'
import React, { useState } from 'react'
import { View } from 'react-native'
import { Provider } from 'react-redux'
import TextInput from 'src/components/TextInput'
import { RecipientType } from 'src/recipients/recipient'
import { resolveId } from 'src/recipients/resolve-id'
import {
  ResolutionKind,
  mergeRecipients,
  useMapResolutionsToRecipients,
  useResolvedRecipients,
  useSendRecipients,
  useUniqueSearchRecipient,
  type NameResolution,
} from 'src/send/hooks'
import { isPhoneVerificationEnabled } from 'src/verify/phoneVerificationEnabled'
import { createMockStore } from 'test/utils'
import {
  mockAccount,
  mockAddressToE164Number,
  mockE164NumberToAddress,
  mockInvitableRecipient2,
  mockInvitableRecipient3,
  mockPhoneRecipientCache,
  mockRecipient,
  mockRecipient2,
  mockRecipient3,
  mockRecipient4,
} from 'test/values'

jest.mock('src/recipients/resolve-id')
jest.mock('src/verify/phoneVerificationEnabled', () => ({
  isPhoneVerificationEnabled: jest.fn(),
}))

beforeEach(() => {
  jest.mocked(isPhoneVerificationEnabled).mockReturnValue(true)
})

const getStore = (phoneNumberVerified: boolean = true) =>
  createMockStore({
    app: {
      phoneNumberVerified,
    },
    send: {
      recentRecipients: [mockRecipient, mockRecipient2],
    },
    recipients: {
      phoneRecipientCache: mockPhoneRecipientCache,
    },
    identity: {
      addressToE164Number: mockAddressToE164Number,
      e164NumberToAddress: mockE164NumberToAddress,
    },
  })

describe('useResolvedRecipients', () => {
  beforeEach(() => {
    jest.mocked(resolveId).mockImplementation(async (id) => {
      // 5555555555 is not a valid US phone number (555 prefix), so parsePhoneNumber
      // returns null and the raw input is used as the search query
      const resolutions =
        id === '5555555555'
          ? [
              {
                wallet_address: mockAccount,
              },
            ]
          : []
      return resolutions
    })
  })

  async function renderHook() {
    const result = jest.fn()

    function TestComponent() {
      const [searchQuery, setSearchQuery] = useState('')
      const recipients = useResolvedRecipients(searchQuery)
      if (recipients.length) {
        result(recipients)
      }
      return (
        <View testID={recipients.length ? 'complete' : 'loading'}>
          <TextInput testID="searchInput" onChangeText={setSearchQuery} value={searchQuery} />
        </View>
      )
    }

    return {
      ...render(
        <Provider store={getStore()}>
          <TestComponent />
        </Provider>
      ),
      result,
    }
  }

  it('resolves and maps recipient', async () => {
    const { result, getByTestId } = await renderHook()

    expect(getByTestId('loading')).toBeTruthy()

    fireEvent.changeText(getByTestId('searchInput'), '55555555')
    fireEvent.changeText(getByTestId('searchInput'), '555555555')
    fireEvent.changeText(getByTestId('searchInput'), '5555555555')

    await waitFor(() => {
      expect(getByTestId('complete')).toBeTruthy()
    })
    expect(resolveId).toHaveBeenCalledTimes(2)
    expect(resolveId).toHaveBeenCalledWith('')
    expect(resolveId).toHaveBeenCalledWith('5555555555')
    expect(result).toHaveBeenCalledWith([
      {
        address: mockAccount.toLowerCase(),
        name: 'John Doe',
        thumbnailPath: undefined,
        contactId: 'contactId',
        e164PhoneNumber: '+14155550000',
        displayNumber: '14155550000',
        recipientType: RecipientType.Address,
      },
    ])
  })
})

describe('useResolvedRecipients with phone sends off', () => {
  it('never queries the phone lookup, even for a phone number', async () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    jest.mocked(resolveId).mockClear().mockResolvedValue(null)

    function TestComponent() {
      const [searchQuery, setSearchQuery] = useState('')
      const recipients = useResolvedRecipients(searchQuery)
      return (
        <View testID={`count-${recipients.length}`}>
          <TextInput testID="searchInput" onChangeText={setSearchQuery} value={searchQuery} />
        </View>
      )
    }

    const { getByTestId } = render(
      <Provider store={getStore()}>
        <TestComponent />
      </Provider>
    )

    fireEvent.changeText(getByTestId('searchInput'), '3001234567')
    await waitFor(() => expect(resolveId).toHaveBeenCalled())

    expect(getByTestId('count-0')).toBeTruthy()
    expect(jest.mocked(resolveId).mock.calls.every(([id]) => id === '')).toBe(true)
  })

  it('starts with an empty lookup when the query is prefilled', async () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    jest.mocked(resolveId).mockClear().mockResolvedValue(null)

    function TestComponent() {
      const recipients = useResolvedRecipients('3001234567')
      return <View testID={`count-${recipients.length}`} />
    }

    const { getByTestId } = render(
      <Provider store={getStore()}>
        <TestComponent />
      </Provider>
    )

    await waitFor(() => expect(resolveId).toHaveBeenCalled())
    expect(getByTestId('count-0')).toBeTruthy()
    expect(jest.mocked(resolveId).mock.calls.every(([id]) => id === '')).toBe(true)
  })
})

describe('useSendRecipients', () => {
  function renderHook(phoneVerified: boolean) {
    const result = jest.fn()

    function TestComponent() {
      const recipients = useSendRecipients()
      result(recipients)
      return null
    }
    render(
      <Provider store={getStore(phoneVerified)}>
        <TestComponent />
      </Provider>
    )

    return result
  }

  it('gets sorted contact and recent recipients', () => {
    const result = renderHook(true)
    expect(result.mock.calls[0][0]).toEqual({
      recentRecipients: [mockRecipient, mockRecipient2],
      contactRecipients: [mockInvitableRecipient3, mockInvitableRecipient2, mockRecipient],
    })
  })

  it('excludes contact recipients if phone number is not verified', () => {
    const result = renderHook(false)
    expect(result.mock.calls[0][0]).toEqual({
      recentRecipients: [mockRecipient, mockRecipient2],
      contactRecipients: [],
    })
  })
})

describe('useSendRecipients with phone sends off', () => {
  const phoneRecentWithAddress = {
    name: 'With address',
    e164PhoneNumber: '+573001112233',
    address: '0x000000000000000000000000000000000000beef',
    recipientType: RecipientType.PhoneNumber,
  }
  const phoneRecentWithoutAddress = {
    name: 'No address',
    e164PhoneNumber: '+573004445566',
    recipientType: RecipientType.PhoneNumber,
  }

  function renderRecents() {
    const result = jest.fn()
    function TestComponent() {
      result(useSendRecipients().recentRecipients)
      return null
    }
    render(
      <Provider
        store={createMockStore({
          send: {
            recentRecipients: [mockRecipient, phoneRecentWithAddress, phoneRecentWithoutAddress],
          },
        })}
      >
        <TestComponent />
      </Provider>
    )
    return result.mock.calls[0][0]
  }

  it('sends phone recents to their address and hides the ones without one', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    expect(renderRecents()).toEqual([
      mockRecipient,
      { ...phoneRecentWithAddress, recipientType: RecipientType.Address },
    ])
  })

  it('keeps phone recents as they are when phone sends are on', () => {
    expect(renderRecents()).toEqual([
      mockRecipient,
      phoneRecentWithAddress,
      phoneRecentWithoutAddress,
    ])
  })
})

describe('mergeRecipients', () => {
  it('orders recipients correctly without duplicates', () => {
    const resolvedRecipients = [mockRecipient3]
    const recentRecipients = [mockRecipient2]
    const contactRecipients = [
      mockRecipient,
      {
        ...mockRecipient3,
        name: 'some other name',
      },
    ]
    const mergedRecipients = mergeRecipients({
      contactRecipients,
      recentRecipients,
      resolvedRecipients,
      uniqueSearchRecipient: mockRecipient4,
    })
    expect(mergedRecipients).toEqual([mockRecipient3, mockRecipient2, mockRecipient])
  })
  it('does not return phone number recipients', () => {
    const mergedRecipients = mergeRecipients({
      contactRecipients: [],
      recentRecipients: [],
      resolvedRecipients: [],
      uniqueSearchRecipient: mockRecipient4,
    })
    expect(mergedRecipients).toEqual([])
  })
  it('uses the unique recipient if none other available', () => {
    const mergedRecipients = mergeRecipients({
      contactRecipients: [],
      recentRecipients: [],
      resolvedRecipients: [],
      uniqueSearchRecipient: mockRecipient3,
    })
    expect(mergedRecipients).toEqual([mockRecipient3])
  })
  it('returns empty list when no recipients available', () => {
    const mergedRecipients = mergeRecipients({
      contactRecipients: [],
      recentRecipients: [],
      resolvedRecipients: [],
    })
    expect(mergedRecipients).toEqual([])
  })
  it('does not dedpulicate undefined address', () => {
    const mergedRecipients = mergeRecipients({
      contactRecipients: [
        {
          ...mockRecipient,
          address: undefined,
        },
      ],
      recentRecipients: [
        {
          ...mockRecipient2,
          e164PhoneNumber: 'fake phone number',
          address: undefined,
        },
      ],
      resolvedRecipients: [],
    })
    expect(mergedRecipients).toEqual([
      {
        ...mockRecipient2,
        e164PhoneNumber: 'fake phone number',
        address: undefined,
      },
      {
        ...mockRecipient,
        address: undefined,
      },
    ])
  })
  it('does not dedpulicate undefined phone number', () => {
    const mergedRecipients = mergeRecipients({
      contactRecipients: [
        {
          ...mockRecipient,
          e164PhoneNumber: undefined,
        },
      ],
      recentRecipients: [
        {
          ...mockRecipient2,
          e164PhoneNumber: undefined,
          address: 'some fake address',
        },
      ],
      resolvedRecipients: [],
    })
    expect(mergedRecipients).toEqual([
      {
        ...mockRecipient2,
        address: 'some fake address',
        e164PhoneNumber: undefined,
      },
      {
        ...mockRecipient,
        e164PhoneNumber: undefined,
      },
    ])
  })
})

describe('useUniqueSearchRecipient', () => {
  function renderHook(searchQuery: string) {
    const result = jest.fn()

    function TestComponent() {
      const recipient = useUniqueSearchRecipient(searchQuery)
      result(recipient)
      return null
    }

    render(
      <Provider store={getStore()}>
        <TestComponent />
      </Provider>
    )

    return result
  }

  it('returns unique phone number recipient', () => {
    const result = renderHook('7255555555')
    expect(result.mock.calls[0][0]).toEqual({
      displayNumber: '(725) 555-5555',
      e164PhoneNumber: '+17255555555',
      recipientType: RecipientType.PhoneNumber,
    })
  })
  it('returns unique address recipient', () => {
    const mockAddress = '0x000000000000000000000000000000000000ABCD'
    const result = renderHook(mockAddress)
    expect(result.mock.calls[0][0]).toEqual({
      address: mockAddress.toLowerCase(),
      recipientType: RecipientType.Address,
    })
  })
  it('returns no results', () => {
    const result = renderHook('neither address nor phone number')
    expect(result.mock.calls[0][0]).toBe(undefined)
  })
  it('returns no phone recipient when phone sends are off', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    const result = renderHook('7255555555')
    expect(result.mock.calls[0][0]).toBe(undefined)
  })
  it('still returns an address recipient when phone sends are off', () => {
    jest.mocked(isPhoneVerificationEnabled).mockReturnValue(false)
    const mockAddress = '0x000000000000000000000000000000000000ABCD'
    const result = renderHook(mockAddress)
    expect(result.mock.calls[0][0]).toEqual({
      address: mockAddress.toLowerCase(),
      recipientType: RecipientType.Address,
    })
  })
})

describe('useMapResolutionsToRecipients', () => {
  function renderHook(searchQuery: string, resolutions: NameResolution[]) {
    const result = jest.fn()

    function TestComponent() {
      const recipients = useMapResolutionsToRecipients(searchQuery, resolutions)
      result(recipients)
      return null
    }

    render(
      <Provider store={getStore()}>
        <TestComponent />
      </Provider>
    )

    return result
  }

  it('returns recipient for address-based resolution', () => {
    const mockResolutions = [
      {
        kind: ResolutionKind.Address,
        address: mockAccount,
      },
    ]
    const result = renderHook('some query', mockResolutions)
    expect(result.mock.calls[0][0][0]).toEqual({
      address: mockAccount.toLowerCase(),
      name: 'John Doe',
      thumbnailPath: undefined,
      contactId: 'contactId',
      e164PhoneNumber: '+14155550000',
      displayNumber: '14155550000',
      recipientType: RecipientType.Address,
    })
  })
  it('returns recipient for nom-based resolution', () => {
    const mockResolutions = [
      {
        kind: ResolutionKind.Nom,
        address: mockAccount,
        name: 'Nom Handle',
      },
    ]
    const result = renderHook('some query', mockResolutions)
    expect(result.mock.calls[0][0][0]).toEqual({
      address: mockAccount.toLowerCase(),
      name: 'nomSpaceRecipient, {"name":"Nom Handle"}',
      recipientType: RecipientType.Nomspace,
    })
  })
  it('returns recipient for nom-based resolution with missing name', () => {
    const mockResolutions = [
      {
        kind: ResolutionKind.Nom,
        address: mockAccount,
      },
    ]
    const result = renderHook('some query', mockResolutions)
    expect(result.mock.calls[0][0][0]).toEqual({
      address: mockAccount.toLowerCase(),
      name: 'nomSpaceRecipient, {"name":"some query"}',
      recipientType: RecipientType.Nomspace,
    })
  })
})
