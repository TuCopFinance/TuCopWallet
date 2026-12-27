import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import { cancelCreateOrRestoreAccount } from 'src/account/actions'
import { OnboardingEvents } from 'src/analytics/Events'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { Actions } from 'src/import/actions'
import ImportWallet from 'src/import/ImportWallet'
import { pendingImport } from 'src/import/pendingImport'
import { navigate, navigateClearingStack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'
import { mockMnemonic } from 'test/values'
import { ONBOARDING_FEATURES_ENABLED } from 'src/config'
import { ToggleableOnboardingFeatures } from 'src/onboarding/types'

const mockScreenProps = { clean: true }

jest.mock('src/statsig')
jest.mock('src/config', () => ({
  ...jest.requireActual('src/config'),
  ONBOARDING_FEATURES_ENABLED: { CloudBackup: false },
}))

describe('ImportWallet', () => {
  beforeEach(() => {
    jest.replaceProperty(
      ONBOARDING_FEATURES_ENABLED,
      ToggleableOnboardingFeatures.CloudBackup,
      false
    )
    jest.clearAllMocks()
  })

  it('renders correctly and is disabled with no text', () => {
    const wrapper = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={ImportWallet} params={mockScreenProps} />
      </Provider>
    )

    expect(wrapper.queryByTestId('HeaderSubTitle')).toBeFalsy()
    expect(wrapper.getByTestId('ImportWalletBackupKeyInputField')).toHaveTextContent('')
    expect(wrapper.getByTestId('ImportWalletButton')).toBeDisabled()
  })

  it('shows the restore step counter when restoring', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore({ account: { choseToRestoreAccount: true } })}>
        <MockedNavigator component={ImportWallet} params={mockScreenProps} />
      </Provider>
    )
    expect(getByTestId('StepProgress')).toHaveProp('accessibilityValue', {
      min: 0,
      max: 1,
      now: 1,
    })
  })

  it('shows no step counter outside the restore flow', () => {
    const { queryByTestId } = render(
      <Provider store={createMockStore({ account: { choseToRestoreAccount: false } })}>
        <MockedNavigator component={ImportWallet} params={mockScreenProps} />
      </Provider>
    )
    expect(queryByTestId('StepProgress')).toBeNull()
  })

  it('calls import with the mnemonic', () => {
    const store = createMockStore()

    const wrapper = render(
      <Provider store={store}>
        <MockedNavigator component={ImportWallet} params={mockScreenProps} />
      </Provider>
    )

    fireEvent(wrapper.getByTestId('ImportWalletBackupKeyInputField'), 'inputChange', mockMnemonic)
    fireEvent.press(wrapper.getByTestId('ImportWalletButton'))

    const allActions = store.getActions()
    const checkActions = allActions.filter((action) => action.type === Actions.IMPORT_PHRASE_CHECK)
    expect(checkActions.length).toBe(1)
    expect(allActions.some((action) => 'phrase' in action)).toBe(false)
    // The phrase stays in memory only, never in an action or in navigation params.
    expect(JSON.stringify(allActions)).not.toContain(mockMnemonic.split(' ')[1])
    expect(pendingImport.get()).toBeTruthy()
    expect(navigate).toHaveBeenCalledWith(Screens.ImportWalletProgress, { phase: 'checking' })
  })

  it('navigates to the welcome screen on cancel when cloud backup is disabled', () => {
    const store = createMockStore()
    const wrapper = render(
      <Provider store={store}>
        <MockedNavigator component={ImportWallet} params={mockScreenProps} />
      </Provider>
    )

    expect(wrapper.queryByText('cancel')).toBeNull()
    expect(wrapper.getByTestId('CancelButton')).toHaveProp('accessibilityLabel', 'cancel')
    fireEvent.press(wrapper.getByTestId('CancelButton'))

    expect(navigateClearingStack).toHaveBeenCalledWith(Screens.Welcome)
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.restore_account_cancel)
    expect(store.getActions()).toEqual([cancelCreateOrRestoreAccount()])
  })

  it('navigates to the import select screen on cancel when cloud backup is enabled', () => {
    jest.replaceProperty(
      ONBOARDING_FEATURES_ENABLED,
      ToggleableOnboardingFeatures.CloudBackup,
      true
    )
    const store = createMockStore()
    const wrapper = render(
      <Provider store={store}>
        <MockedNavigator component={ImportWallet} params={mockScreenProps} />
      </Provider>
    )

    fireEvent.press(wrapper.getByTestId('CancelButton'))

    expect(navigate).toHaveBeenCalledWith(Screens.ImportSelect)
    expect(AppAnalytics.track).toHaveBeenCalledWith(OnboardingEvents.restore_account_cancel)
    expect(store.getActions()).toEqual([])
  })
})
