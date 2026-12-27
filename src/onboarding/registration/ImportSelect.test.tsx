import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { CUSTOM_HEADER_HEIGHT } from 'src/components/header/CustomHeader'
import { Provider } from 'react-redux'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import ImportSelect from 'src/onboarding/registration/ImportSelect'
import { createMockStore, getMockStackScreenProps } from 'test/utils'

jest.mock('src/analytics/AppAnalytics')
const mockScreenProps = getMockStackScreenProps(Screens.ImportSelect)

describe('ImportSelect', () => {
  it('renders correctly with only the recovery-phrase option (keyless backup hidden)', () => {
    const { getByText, queryByText } = render(
      <Provider store={createMockStore()}>
        <ImportSelect {...mockScreenProps} />
      </Provider>
    )

    expect(getByText('importSelect.title')).toBeTruthy()
    expect(getByText('importSelect.description')).toBeTruthy()
    expect(getByText('importSelect.recoveryPhrase.title')).toBeTruthy()
    expect(getByText('importSelect.recoveryPhrase.description')).toBeTruthy()
    // Keyless backup option is intentionally hidden until known bugs are fixed.
    expect(queryByText('importSelect.emailAndPhone.title')).toBeNull()
  })

  it('should be able to navigate to mnemonic restore', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <ImportSelect {...mockScreenProps} />
      </Provider>
    )

    fireEvent.press(getByTestId('ImportSelect/Mnemonic'))
    expect(navigate).toHaveBeenCalledWith(Screens.ImportWallet, { clean: true })
  })

  it('starts its content below the header even when the native header reports no height', () => {
    const { UNSAFE_getByType } = render(
      <Provider store={createMockStore()}>
        <ImportSelect {...mockScreenProps} />
      </Provider>
    )

    // The global mock makes useHeaderHeight return 0, like iOS does here.
    const scroll = UNSAFE_getByType(ScrollView)
    expect(StyleSheet.flatten(scroll.props.style).marginTop).toBe(CUSTOM_HEADER_HEIGHT)
  })
})
