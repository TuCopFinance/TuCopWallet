import { fireEvent, render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { RegulatoryTerms as RegulatoryTermsClass } from 'src/onboarding/registration/RegulatoryTerms'
import { firstOnboardingScreen } from 'src/onboarding/steps'
import { getDynamicConfigParams } from 'src/statsig'
import { navigateToURI } from 'src/utils/linking'
import { createMockStore, getMockI18nProps } from 'test/utils'

jest.mock('src/onboarding/steps')
jest.mock('src/statsig')
jest.mock('src/utils/linking')

const esTerms = require('../../../locales/es-419/translation.json').terms.v5
const enTerms = require('../../../locales/base/translation.json').terms.v5

describe('RegulatoryTerms legal copy', () => {
  it('keeps every clause of the old disclaimer in Spanish', () => {
    expect(esTerms.walletBody).toContain('ni siquiera TuCOP')
    expect(esTerms.walletBody).toContain('recuperar tu frase')
    expect(esTerms.walletBody).toContain('cambiar o deshacer transacciones')
    expect(esTerms.walletBody).toContain('recuperar fondos perdidos')
    expect(esTerms.riskBody).toContain('puedes perder plata')
    expect(esTerms.riskBody).toContain('riesgo de pérdida')
  })

  it('keeps every clause of the old disclaimer in English', () => {
    expect(enTerms.walletBody).toContain('not even TuCOP')
    expect(enTerms.walletBody).toContain('recover your phrase')
    expect(enTerms.walletBody).toContain('change or undo transactions')
    expect(enTerms.walletBody).toContain('recover lost funds')
    expect(enTerms.riskBody).toContain('you can lose money')
    expect(enTerms.riskBody).toContain('risk of financial loss')
  })
})

describe('RegulatoryTermsScreen', () => {
  const acceptTerms = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getDynamicConfigParams).mockReturnValue({
      links: {
        privacy: 'https://www.example.com/privacy',
        tos: 'https://www.example.com/tos',
      },
    })
  })

  const renderScreen = (choseToRestoreAccount = false) =>
    render(
      <Provider store={createMockStore({})}>
        <RegulatoryTermsClass
          {...getMockI18nProps()}
          acceptTerms={acceptTerms}
          recoveringFromStoreWipe={false}
          choseToRestoreAccount={choseToRestoreAccount}
        />
      </Provider>
    )

  it('renders the three points and both links', () => {
    const { getByText, getByTestId } = renderScreen()

    expect(getByText('terms.v5.title')).toBeTruthy()
    expect(getByText('terms.v5.walletTitle')).toBeTruthy()
    expect(getByText('terms.v5.dataTitle')).toBeTruthy()
    expect(getByText('terms.v5.riskTitle')).toBeTruthy()

    fireEvent.press(getByTestId('Terms/FullTerms'))
    expect(navigateToURI).toHaveBeenCalledWith('https://www.example.com/tos')
    fireEvent.press(getByTestId('Terms/Privacy'))
    expect(navigateToURI).toHaveBeenCalledWith('https://www.example.com/privacy')
  })

  it('stores the acceptance', () => {
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('AcceptTermsButton'))
    expect(acceptTerms).toHaveBeenCalled()
  })

  it('navigates to PincodeSet when creating', () => {
    jest.mocked(firstOnboardingScreen).mockReturnValue(Screens.PincodeSet)
    const { getByTestId } = renderScreen()
    fireEvent.press(getByTestId('AcceptTermsButton'))
    expect(firstOnboardingScreen).toHaveBeenCalledWith({
      recoveringFromStoreWipe: false,
      choseToRestoreAccount: false,
    })
    expect(navigate).toHaveBeenCalledWith(Screens.PincodeSet)
  })

  it('passes the restore choice on', () => {
    jest.mocked(firstOnboardingScreen).mockReturnValue(Screens.ImportWallet)
    const { getByTestId } = renderScreen(true)
    fireEvent.press(getByTestId('AcceptTermsButton'))
    expect(firstOnboardingScreen).toHaveBeenCalledWith({
      recoveringFromStoreWipe: false,
      choseToRestoreAccount: true,
    })
    expect(navigate).toHaveBeenCalledWith(Screens.ImportWallet)
  })
})
