import { act, fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import SupportContact, { emailErrorKey, validateEmail } from 'src/account/SupportContact'
import { sendSupportRequest } from 'src/account/zendesk'
import { MultichainBetaStatus } from 'src/app/actions'
import { APP_NAME } from 'src/config'
import i18n from 'src/i18n'
import { Screens } from 'src/navigator/Screens'
import Logger from 'src/utils/Logger'
import { createMockStore, getMockStackScreenProps } from 'test/utils'
import { mockNavigation } from 'test/values'

jest.mock('src/account/zendesk')

beforeEach(() => {
  jest.clearAllMocks()
})

describe('validateEmail', () => {
  it.each([
    ['bar', false],
    ['bar@', false],
    ['bar@foo', false],
    ['bar@foo.', false],
    ['bar@foo.c', false],
    ['bar@foo.co', true],
    ['bar@foo..co', false],
    ['อีเมลทดสอบ@ยูเอทดสอบ.ไทย', true],
    ['อีเมลทดสอบ@ทีเอชนิค.องค์กร.ไทย', true],
    ['bar@random.foos', true],
  ])('validates email %s', (email, expected) => {
    expect(validateEmail(email)).toBe(expected)
  })
})

describe('emailErrorKey', () => {
  it.each([
    ['bar@foo.co', null],
    ['bar@foo', 'supportFlow.emailNoTld'],
    ['bar', 'tucopramp.emailInvalid'],
    ['bar@', 'tucopramp.emailInvalid'],
  ])('classifies %s', (email, expected) => {
    expect(emailErrorKey(email)).toBe(expected)
  })
})

describe('Contact', () => {
  const mockedLogAttachments = Logger.getLogsToAttach as jest.Mock
  const logAttachments = [
    { path: 'logs/log1.txt', type: 'text', name: 'log1.txt' },
    { path: 'logs/log2.txt', type: 'text', name: 'log2.txt' },
  ]

  beforeEach(() => {
    mockedLogAttachments.mockResolvedValue(logAttachments)
  })

  function renderContact(
    params?: Parameters<typeof getMockStackScreenProps<Screens.SupportContact>>[1],
    storeOverrides: Parameters<typeof createMockStore>[0] = {}
  ) {
    const props = params
      ? getMockStackScreenProps(Screens.SupportContact, params)
      : getMockStackScreenProps(Screens.SupportContact)
    return render(
      <Provider
        store={createMockStore({
          app: { multichainBetaStatus: MultichainBetaStatus.OptedOut },
          account: { name: 'My Name' },
          ...storeOverrides,
        })}
      >
        <SupportContact {...props} />
      </Provider>
    )
  }

  it('asks for the message first and keeps Continuar disabled while empty', () => {
    const { getByTestId, getByText, queryByTestId } = renderContact()

    expect(getByText('supportFlow.messageTitle')).toBeTruthy()
    expect(getByTestId('SupportContact/Continue')).toBeDisabled()
    fireEvent.changeText(getByTestId('MessageEntry'), '   ')
    expect(getByTestId('SupportContact/Continue')).toBeDisabled()
    fireEvent.changeText(getByTestId('MessageEntry'), 'Test Message')
    expect(getByTestId('SupportContact/Continue')).toBeEnabled()
    // No name field: the profile name is used
    expect(queryByTestId('NameEntry')).toBeFalsy()
  })

  it('submits zendesk request with logs, message, email, and the profile name', async () => {
    const { getByTestId, getByText } = renderContact()
    fireEvent.changeText(getByTestId('MessageEntry'), 'Test Message')
    fireEvent.press(getByTestId('SupportContact/Continue'))

    expect(getByText('supportFlow.emailTitle')).toBeTruthy()
    fireEvent.changeText(getByTestId('EmailEntry'), 'my@email.com')
    await act(() => {
      fireEvent.press(getByTestId('SubmitContactForm'))
    })

    expect(sendSupportRequest).toHaveBeenCalledWith({
      message: 'Test Message',
      userProperties: {
        appName: APP_NAME,
        address: '0x0000000000000000000000000000000000007e57',
        apiLevel: -1,
        buildNumber: '1',
        country: 'US',
        deviceBrand: 'someBrand',
        deviceId: 'someDeviceId',
        deviceModel: 'someModel',
        hooksPreviewEnabled: false,
        multichainBetaStatus: 'OptedOut',
        network: 'mainnet',
        numberVerifiedCentralized: false,
        os: 'android',
        region: null,
        sessionId: '',
        systemVersion: '7.1',
        version: '0.0.1',
      },
      logFiles: logAttachments,
      userEmail: 'my@email.com',
      userName: 'My Name',
      subject: i18n.t('supportEmailSubject', { appName: APP_NAME, user: '+1415555XXXX' }),
    })
    expect(getByTestId('SupportContact/Sent')).toBeTruthy()
    expect(getByText('supportFlow.sentBody, {"email":"my@email.com"}')).toBeTruthy()

    fireEvent.press(getByTestId('SupportContact/ChangeEmail'))
    expect(getByTestId('EmailEntry').props.value).toBe('my@email.com')
    fireEvent.press(getByTestId('SubmitContactForm'))
  })

  it('skips the logs when the switch is off', async () => {
    const { getByTestId } = renderContact()
    fireEvent.changeText(getByTestId('MessageEntry'), 'Test Message')
    fireEvent.press(getByTestId('SupportContact/Continue'))
    fireEvent.changeText(getByTestId('EmailEntry'), 'my@email.com')
    fireEvent(getByTestId('SwitchLogs'), 'valueChange', false)
    await act(() => {
      fireEvent.press(getByTestId('SubmitContactForm'))
    })
    expect(sendSupportRequest).toHaveBeenCalledWith(expect.objectContaining({ logFiles: [] }))
  })

  it('shows an email error and does not send', async () => {
    const { getByTestId, getByText } = renderContact()
    fireEvent.changeText(getByTestId('MessageEntry'), 'Test Message')
    fireEvent.press(getByTestId('SupportContact/Continue'))
    fireEvent.changeText(getByTestId('EmailEntry'), 'my@email')
    await act(() => {
      fireEvent.press(getByTestId('SubmitContactForm'))
    })
    expect(getByText('supportFlow.emailNoTld')).toBeTruthy()
    expect(sendSupportRequest).not.toHaveBeenCalled()
  })

  it('keeps the fields and lets the user retry when sending fails', async () => {
    jest.mocked(sendSupportRequest).mockRejectedValueOnce(new Error('offline'))
    const { getByTestId } = renderContact()
    fireEvent.changeText(getByTestId('MessageEntry'), 'Test Message')
    fireEvent.press(getByTestId('SupportContact/Continue'))
    fireEvent.changeText(getByTestId('EmailEntry'), 'my@email.com')
    await act(() => {
      fireEvent.press(getByTestId('SubmitContactForm'))
    })

    expect(getByTestId('SupportContact/Failed')).toBeTruthy()
    expect(getByTestId('EmailEntry').props.value).toBe('my@email.com')
    expect(getByTestId('SubmitContactForm')).toBeEnabled()

    await act(() => {
      fireEvent.press(getByTestId('SubmitContactForm'))
    })
    expect(sendSupportRequest).toHaveBeenCalledTimes(2)
    expect(getByTestId('SupportContact/Sent')).toBeTruthy()
  })

  it('goes back from step 2 to step 1 keeping the message', async () => {
    const { getByTestId } = renderContact()
    fireEvent.changeText(getByTestId('MessageEntry'), 'Test Message')
    fireEvent.press(getByTestId('SupportContact/Continue'))

    const calls = jest.mocked(mockNavigation.addListener).mock.calls
    const listener = calls[calls.length - 1][1] as unknown as (event: {
      preventDefault: () => void
    }) => void
    const preventDefault = jest.fn()
    await act(async () => {
      listener({ preventDefault })
    })

    expect(preventDefault).toHaveBeenCalled()
    expect(getByTestId('MessageEntry').props.value).toBe('Test Message')
  })

  it('shows the order and sends its id with the message', async () => {
    const { getByTestId, getByText } = renderContact({
      prefilledText: 'Help with my order',
      order: {
        id: 'ord_1234567890abcdef',
        summary: 'Compra de Dolares',
        status: { label: 'En curso', variant: 'info' },
      },
    })

    expect(getByTestId('SupportContact/Order')).toBeTruthy()
    expect(getByText('ord_1234567890abcdef')).toBeTruthy()
    expect(getByText('En curso')).toBeTruthy()
    expect(getByTestId('MessageEntry').props.value).toBe('Help with my order')

    fireEvent.press(getByTestId('SupportContact/Continue'))
    fireEvent.changeText(getByTestId('EmailEntry'), 'my@email.com')
    await act(() => {
      fireEvent.press(getByTestId('SubmitContactForm'))
    })
    expect(sendSupportRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'supportFlow.orderPrefix, {"id":"ord_1234567890abcdef"}\n\nHelp with my order',
      })
    )
  })

  it('shows the offline state without internet', () => {
    const { getByTestId, queryByTestId } = renderContact(undefined, {
      networkInfo: { connected: false },
    })
    expect(getByTestId('SupportContact/Offline')).toBeTruthy()
    expect(queryByTestId('MessageEntry')).toBeFalsy()
  })
})
