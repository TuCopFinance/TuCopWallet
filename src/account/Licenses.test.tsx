import { render } from '@testing-library/react-native'
import * as React from 'react'
import 'react-native'
import { Provider } from 'react-redux'
import Licenses from 'src/account/Licenses'
import { createMockStore } from 'test/utils'

describe('Licenses', () => {
  it('explains the notices above the license text', () => {
    const { getByTestId, getByText } = render(
      <Provider store={createMockStore({})}>
        <Licenses />
      </Provider>
    )
    expect(getByTestId('Licenses/Intro')).toBeTruthy()
    expect(getByText('legalScreen.licensesIntro')).toBeTruthy()
  })
})
