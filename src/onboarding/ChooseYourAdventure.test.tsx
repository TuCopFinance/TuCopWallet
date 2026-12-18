import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { OnboardingEvents } from 'src/analytics/Events'
import {
  navigate,
  navigateHome,
  navigateHomeAndThenToScreen,
} from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import ChooseYourAdventure from 'src/onboarding/ChooseYourAdventure'
import { AdventureCardName } from 'src/onboarding/types'
import { createMockStore } from 'test/utils'
import { mockAccount, mockAccount2 } from 'test/values'

const expectedCardOrder = [AdventureCardName.Add, AdventureCardName.Earn, AdventureCardName.Profile]

function renderScreen({
  account = mockAccount,
  backupCompleted = true,
}: { account?: string; backupCompleted?: boolean } = {}) {
  const store = createMockStore({
    web3: { account },
    account: { backupCompleted },
  })
  return render(
    <Provider store={store}>
      <ChooseYourAdventure />
    </Provider>
  )
}

describe('ChooseYourAdventure', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it.each([mockAccount, mockAccount2])('shows the cards in a fixed order for %s', (account) => {
    const { getAllByTestId } = renderScreen({ account })
    const ids = getAllByTestId(/^AdventureCard\//).map((card) => card.props.testID)
    expect(ids).toEqual(expectedCardOrder.map((name) => `AdventureCard/${name}`))
  })

  it('shows the saved copy when the phrase was verified', () => {
    const { getByText, getByTestId } = renderScreen({ backupCompleted: true })
    expect(getByText('chooseYourAdventure.v5.title')).toBeTruthy()
    expect(getByTestId('ChooseYourAdventure/Body')).toHaveTextContent(
      'chooseYourAdventure.v5.bodySaved'
    )
  })

  it('reminds the user when the phrase is still pending', () => {
    const { getByTestId } = renderScreen({ backupCompleted: false })
    expect(getByTestId('ChooseYourAdventure/Body')).toHaveTextContent(
      'chooseYourAdventure.v5.bodyPending'
    )
  })

  it('goes to the deposit flow for add', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId(`AdventureCard/${AdventureCardName.Add}`))
    expect(navigateHome).toHaveBeenLastCalledWith()
    expect(navigate).toHaveBeenCalledWith(Screens.SelectRampProvider, { direction: 'onramp' })
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(OnboardingEvents.cya_button_press, {
      position: 1,
      cardName: AdventureCardName.Add,
      cardOrder: expectedCardOrder,
    })
  })

  it('goes to earn', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId(`AdventureCard/${AdventureCardName.Earn}`))
    expect(navigateHomeAndThenToScreen).toHaveBeenLastCalledWith(Screens.EarnHome)
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(OnboardingEvents.cya_button_press, {
      position: 2,
      cardName: AdventureCardName.Earn,
      cardOrder: expectedCardOrder,
    })
  })

  it('goes to profile', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId(`AdventureCard/${AdventureCardName.Profile}`))
    expect(navigateHomeAndThenToScreen).toHaveBeenLastCalledWith(Screens.Profile)
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(OnboardingEvents.cya_button_press, {
      position: 3,
      cardName: AdventureCardName.Profile,
      cardOrder: expectedCardOrder,
    })
  })

  it('goes home', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('ChooseYourAdventure/Later'))
    expect(navigateHome).toHaveBeenLastCalledWith()
    expect(AppAnalytics.track).toHaveBeenLastCalledWith(OnboardingEvents.cya_later, {
      cardOrder: expectedCardOrder,
    })
  })
})
