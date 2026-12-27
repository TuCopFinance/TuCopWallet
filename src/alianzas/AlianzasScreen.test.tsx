import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import AlianzasScreen from 'src/alianzas/AlianzasScreen'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig/hooks', () => ({ useFeatureGate: jest.fn() }))

const mockSubsidy = {
  status: 'loading' as string,
  updating: false,
  retry: jest.fn(),
}
jest.mock('src/home/useSubsidyCardStatus', () => ({
  useSubsidyCardStatus: () => mockSubsidy,
}))

function renderScreen() {
  return render(
    <Provider store={createMockStore()}>
      <MockedNavigator component={AlianzasScreen} />
    </Provider>
  )
}

describe('AlianzasScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSubsidy.status = 'loading'
    mockSubsidy.updating = false
    jest
      .mocked(useFeatureGate)
      .mockImplementation((gate) => gate === StatsigFeatureGates.SHOW_SUBSIDY)
  })

  it('with no programs shows the empty state once, without "Pronto mas aliados"', () => {
    jest.mocked(useFeatureGate).mockReturnValue(false)
    const { getByTestId, queryByText } = renderScreen()
    expect(getByTestId('Alianzas/Empty')).toBeTruthy()
    expect(queryByText('alianzas.screen.more')).toBeNull()
  })

  it('keeps "Pronto mas aliados" under the programs', () => {
    expect(renderScreen().getByText('alianzas.screen.more')).toBeTruthy()
  })

  it('claims the subsidy in one tap when it is available', () => {
    mockSubsidy.status = 'claimable'
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('Alianzas/Subsidy/Claim'))
    expect(navigate).toHaveBeenCalledWith(Screens.ReFiColombiaSubsidies)
  })

  it('shows a claimed subsidy as claimed', () => {
    mockSubsidy.status = 'claimed'
    const { getByText, queryByTestId } = renderScreen()
    expect(getByText('tabHome.reFiColombiaSubsidies.claimedTitle')).toBeTruthy()
    expect(getByText('tabHome.reFiColombiaSubsidies.claimedSubtitle')).toBeTruthy()
    expect(queryByTestId('Alianzas/Subsidy/Claim')).toBeNull()
  })

  it('keeps a known claim on screen with "actualizando" while it is re-read', () => {
    mockSubsidy.status = 'claimed'
    mockSubsidy.updating = true
    const { getByText, queryByTestId } = renderScreen()
    expect(getByText('tabHome.reFiColombiaSubsidies.updating')).toBeTruthy()
    expect(queryByTestId('Alianzas/Subsidy/Retry')).toBeNull()
  })

  it('shows a retry, never a guessed status, when the subsidy cannot be read', () => {
    mockSubsidy.status = 'error'
    const { getByText, getByTestId, queryByText } = renderScreen()
    expect(getByText('tabHome.reFiColombiaSubsidies.statusError')).toBeTruthy()
    expect(queryByText('tabHome.reFiColombiaSubsidies.claimedTitle')).toBeNull()
    fireEvent.press(getByTestId('Alianzas/Subsidy/Retry'))
    expect(mockSubsidy.retry).toHaveBeenCalledTimes(1)
  })

  it('hides the subsidy when its switch is off', () => {
    mockSubsidy.status = 'claimable'
    jest.mocked(useFeatureGate).mockReturnValue(false)
    const { getByTestId, queryByTestId } = renderScreen()
    expect(getByTestId('AlianzasScreen')).toBeTruthy()
    expect(queryByTestId('Alianzas/Subsidy')).toBeNull()
    expect(queryByTestId('Alianzas/Subsidy/Claim')).toBeNull()
  })

  it('shows the donation only behind its flag', () => {
    expect(renderScreen().queryByTestId('Alianzas/Donation')).toBeNull()
    jest.mocked(useFeatureGate).mockReturnValue(true)
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('Alianzas/Donation'))
    expect(navigate).toHaveBeenCalledWith(Screens.EarthquakeDonationIntro)
  })
})
