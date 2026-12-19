import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Platform } from 'react-native'
import { Provider } from 'react-redux'
import { getDynamicConfigParams } from 'src/statsig'
import { navigateToURI } from 'src/utils/linking'
import WebViewScreen from 'src/webview/WebViewScreen'
import MockedNavigator from 'test/MockedNavigator'
import { createMockStore } from 'test/utils'

jest.mock('src/statsig')
jest.mock('src/utils/linking')

const dappUri = 'https://somedapp.url'

describe('WebViewScreen', () => {
  beforeEach(() => {
    jest.mocked(getDynamicConfigParams).mockReturnValue({
      disabledMediaPlaybackRequiresUserActionOrigins: [],
    })
  })

  it('should render the correct components', () => {
    const { getByText, getByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator
          component={WebViewScreen}
          params={{
            uri: dappUri,
          }}
        />
      </Provider>
    )

    expect(getByTestId('WebViewScreen/CloseButton').props.accessibilityLabel).toBe('close')
    expect(getByText('somedapp.url')).toBeTruthy()
    expect(getByTestId('WebViewScreen/Progress')).toBeTruthy()
    expect(getByTestId('RNWebView').props.source.uri).toEqual(dappUri)
    expect(getByTestId('RNWebView').props.mediaPlaybackRequiresUserAction).toBe(true)
    expect(getByTestId('WebViewScreen/Refresh')).toBeTruthy()
    expect(getByTestId('WebViewScreen/GoBack')).toBeDisabled()
    expect(getByTestId('WebViewScreen/GoForward')).toBeDisabled()
    expect(getByTestId('WebViewScreen/OpenBottomSheet')).toBeTruthy()
    expect(getByTestId('WebViewScreen/KeyboardAwareView')).toBeTruthy()
  })

  it('should set the mediaPlaybackRequiresUserAction prop according to the url', () => {
    const uri = 'https://somedapp.url'
    jest.mocked(getDynamicConfigParams).mockReturnValue({
      disabledMediaPlaybackRequiresUserActionOrigins: [uri],
    })

    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator
          component={WebViewScreen}
          params={{
            uri,
          }}
        />
      </Provider>
    )

    expect(getByTestId('RNWebView').props.mediaPlaybackRequiresUserAction).toBe(false)
  })

  it('hides the progress bar once the page is loaded', async () => {
    const { getByTestId, queryByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={WebViewScreen} params={{ uri: dappUri }} />
      </Provider>
    )
    await act(async () => {
      getByTestId('RNWebView').props.onLoadProgress({ nativeEvent: { progress: 1 } })
    })
    expect(queryByTestId('WebViewScreen/Progress')).toBeFalsy()
  })

  it('shows a retry card when the page fails to load', () => {
    const { getByTestId } = render(
      <Provider store={createMockStore()}>
        <MockedNavigator component={WebViewScreen} params={{ uri: dappUri }} />
      </Provider>
    )
    const errorView = render(getByTestId('RNWebView').props.renderError())
    expect(errorView.getByText('webView.errorTitle')).toBeTruthy()
    fireEvent.press(errorView.getByTestId('WebViewScreen/OpenInBrowser'))
    expect(navigateToURI).toHaveBeenCalledWith(dappUri)
    expect(errorView.getByTestId('WebViewScreen/Retry')).toBeTruthy()
  })

  it('shows the offline state without internet', () => {
    const { getByTestId, queryByTestId } = render(
      <Provider store={createMockStore({ networkInfo: { connected: false } })}>
        <MockedNavigator component={WebViewScreen} params={{ uri: dappUri }} />
      </Provider>
    )
    expect(getByTestId('WebViewScreen/Offline')).toBeTruthy()
    expect(queryByTestId('RNWebView')).toBeFalsy()
  })

  describe('Android bottom sheet', () => {
    beforeEach(() => {
      Platform.OS = 'android'
    })

    it('should render android bottom sheet when triple dot icon tapped', async () => {
      const { getByTestId } = render(
        <Provider store={createMockStore()}>
          <MockedNavigator
            component={WebViewScreen}
            params={{
              uri: dappUri,
            }}
          />
        </Provider>
      )

      fireEvent.press(getByTestId('WebViewScreen/OpenBottomSheet'))
      expect(getByTestId('WebViewAndroidBottomSheet')).toBeTruthy()
    })
  })
})
