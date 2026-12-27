import { NavigationContainer, ParamListBase } from '@react-navigation/native'
import { NativeStackScreenProps, createNativeStackNavigator } from '@react-navigation/native-stack'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Text, View } from 'react-native'
import Button from 'src/components/Button'
import {
  navigate,
  navigateBack,
  navigateHome,
  navigateHomeAndThenToScreen,
  navigationRef,
  navigatorIsReadyRef,
  popToScreen,
} from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'

const Stack = createNativeStackNavigator()

const TestScreen = ({ route }: NativeStackScreenProps<ParamListBase>) => (
  <View>
    <Text>Screen {route.name}</Text>
    <Text testID={`params-${route.name}`}>{JSON.stringify(route.params ?? null)}</Text>
    <Button onPress={() => navigate(Screens.Profile)} text="Push Profile" />
    <Button
      onPress={() => popToScreen(Screens.SelectRampProvider, { direction: 'offramp' })}
      text="Back to Ramp Chooser"
    />
    <Button onPress={() => navigateBack()} text="Back" />
    <Button
      onPress={() => navigate(Screens.WithdrawDestination, { draft: 'd' } as any)}
      text="Go to Destination"
    />
    <Button
      onPress={() => navigate(Screens.WithdrawDestination, { draft: 'd', addNew: true } as any)}
      text="Add New Destination"
    />
    <Button
      onPress={() =>
        popToScreen(Screens.WithdrawDestination, { draft: 'd', added: 'k', addNew: false } as any)
      }
      text="Save New Destination"
    />
    <Button
      onPress={() => navigate(Screens.SelectRampProvider, { direction: 'onramp' })}
      text="Go to Ramp Chooser"
    />
    <Button onPress={() => navigateHomeAndThenToScreen(Screens.Profile)} text="Go to Profile" />
    <Button onPress={() => navigateHome()} text="Go To Home" />
  </View>
)

const MockedNavigator = () => {
  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => {
        navigatorIsReadyRef.current = true
      }}
    >
      <Stack.Navigator initialRouteName={Screens.TabNavigator}>
        <Stack.Screen name={Screens.TabNavigator} component={TestScreen} />
        <Stack.Screen name={Screens.Profile} component={TestScreen} />
        <Stack.Screen name={Screens.SelectRampProvider} component={TestScreen} />
        <Stack.Screen name={Screens.WithdrawDestination} component={TestScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}

jest.unmock('src/navigator/NavigationService')
jest.unmock('@react-navigation/native')
jest.mock('src/statsig')

describe('NavigationService', () => {
  it('popToScreen hands its params to the screen it goes back to', async () => {
    const { getByText, getAllByText, getByTestId } = render(<MockedNavigator />)
    fireEvent.press(getByText('Go to Ramp Chooser'))
    await waitFor(() => expect(getByText('Screen SelectRampProvider')).toBeTruthy())
    fireEvent.press(getAllByText('Push Profile').slice(-1)[0])
    await waitFor(() => expect(getByText('Screen Profile')).toBeTruthy())
    fireEvent.press(getAllByText('Back to Ramp Chooser').slice(-1)[0])
    await waitFor(() =>
      expect(getByTestId(`params-${Screens.SelectRampProvider}`)).toHaveTextContent(
        '{"direction":"offramp"}'
      )
    )
  })

  it('shows the list again after adding a destination from a saved list', async () => {
    const { getByText, getAllByText, getByTestId } = render(<MockedNavigator />)
    fireEvent.press(getByText('Go to Destination'))
    await waitFor(() => expect(getByText('Screen WithdrawDestination')).toBeTruthy())
    // "+ agregar" sets addNew on the same screen.
    fireEvent.press(getAllByText('Add New Destination').slice(-1)[0])
    await waitFor(() =>
      expect(getByTestId(`params-${Screens.WithdrawDestination}`)).toHaveTextContent(
        '"addNew":true',
        { exact: false } as any
      )
    )
    fireEvent.press(getAllByText('Push Profile').slice(-1)[0])
    await waitFor(() => expect(getByText('Screen Profile')).toBeTruthy())
    fireEvent.press(getAllByText('Save New Destination').slice(-1)[0])
    await waitFor(() => expect(getByText('Screen WithdrawDestination')).toBeTruthy())
    const params = JSON.parse(
      getByTestId(`params-${Screens.WithdrawDestination}`).props.children as string
    )
    expect(params).toEqual({ draft: 'd', addNew: false, added: 'k' })
  })

  it('navigate and navigateHome works correctly', async () => {
    const { getByText } = render(<MockedNavigator />)
    fireEvent.press(getByText('Go to Ramp Chooser'))
    await waitFor(() => expect(getByText('Screen SelectRampProvider')).toBeTruthy())
    fireEvent.press(getByText('Go To Home'))
    await waitFor(() => expect(getByText('Screen TabNavigator')).toBeTruthy())
  })

  it('navigateBack works correctly', async () => {
    const { getByText } = render(<MockedNavigator />)
    // 2 screens on stack
    fireEvent.press(getByText('Go to Ramp Chooser'))
    await waitFor(() => expect(getByText('Screen SelectRampProvider')).toBeTruthy())
    fireEvent.press(getByText('Back'))
    await waitFor(() => expect(getByText('Screen TabNavigator')).toBeTruthy())

    // 3 screens on stack
    fireEvent.press(getByText('Go to Profile'))
    await waitFor(() => expect(getByText('Screen Profile')).toBeTruthy())
    fireEvent.press(getByText('Go to Ramp Chooser'))
    await waitFor(() => expect(getByText('Screen SelectRampProvider')).toBeTruthy())
    fireEvent.press(getByText('Back'))
    await waitFor(() => expect(getByText('Screen Profile')).toBeTruthy())
  })

  it('navigateHomeAndThenToScreen works correctly', async () => {
    const { getByText } = render(<MockedNavigator />)

    fireEvent.press(getByText('Go to Ramp Chooser'))
    await waitFor(() => expect(getByText('Screen SelectRampProvider')).toBeTruthy())
    fireEvent.press(getByText('Go to Profile'))
    await waitFor(() => expect(getByText('Screen Profile')).toBeTruthy())
    fireEvent.press(getByText('Back'))
    await waitFor(() => expect(getByText('Screen TabNavigator')).toBeTruthy())
  })
})
