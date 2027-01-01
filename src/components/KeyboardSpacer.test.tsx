import { render } from '@testing-library/react-native'
import React from 'react'
import { Keyboard, Platform } from 'react-native'
import KeyboardSpacer from 'src/components/KeyboardSpacer'

function onPlatform(os: 'ios' | 'android', version: number) {
  jest.replaceProperty(Platform, 'OS', os)
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version)
}

describe('KeyboardSpacer', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('listens to the keyboard on iOS', () => {
    const addListener = jest.spyOn(Keyboard, 'addListener')
    onPlatform('ios', 17)
    render(<KeyboardSpacer />)
    expect(addListener).toHaveBeenCalledWith('keyboardWillShow', expect.any(Function))
  })

  it('listens to the keyboard on Android before 15', () => {
    const addListener = jest.spyOn(Keyboard, 'addListener')
    onPlatform('android', 34)
    render(<KeyboardSpacer />)
    expect(addListener).toHaveBeenCalledWith('keyboardDidShow', expect.any(Function))
  })

  it('stays at 0 on Android 15+, where the native padding lifts the content', () => {
    const addListener = jest.spyOn(Keyboard, 'addListener')
    onPlatform('android', 35)
    render(<KeyboardSpacer />)
    expect(addListener).not.toHaveBeenCalled()
  })
})
