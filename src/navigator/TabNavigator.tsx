import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NativeStackHeaderProps, NativeStackScreenProps } from '@react-navigation/native-stack'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import TabActivity from 'src/home/TabActivity'
import TabHome from 'src/home/TabHome'
import Activity from 'src/icons/features/Activity'
import Grow from 'src/icons/tab-home/Grow'
import SwapIcon from 'src/icons/tab-home/Swap'
import TabInvest from 'src/invest/TabInvest'
import { tabHeader } from 'src/navigator/Headers'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useFeatureGate } from 'src/statsig/hooks'
import { StatsigFeatureGates } from 'src/statsig/types'
import { LABEL_MAX_FONT_SCALE } from 'src/styles/screenSize'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import SwapScreen from 'src/swap/SwapScreen'
import HomeTab from 'src/icons/HomeTab'

const Tab = createBottomTabNavigator()

// Base tab-bar height without accounting for the device's bottom safe area.
// The full rendered height becomes TAB_BAR_BASE_HEIGHT + insets.bottom, so
// on devices with an edge-to-edge display + gesture bar or 3-button nav
// (Xiaomi 14T Pro, most modern Android, iPhones with the home indicator)
// the labels stay above the system navigation area instead of overlapping.
const TAB_BAR_BASE_HEIGHT = 60
// Breathing room under the labels on phones with no bottom inset (iPhone SE,
// Android with the buttons drawn outside the app).
export const TAB_BAR_MIN_BOTTOM_SPACE = 8

type Props = NativeStackScreenProps<StackParamList, Screens.TabNavigator>

function TabLabel({ text, icon, color }: { text: string; icon: React.ReactNode; color: string }) {
  return (
    <View style={styles.tabLabel}>
      <View style={styles.tabIcon}>{icon}</View>
      <Text
        style={[styles.tabText, { color }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        maxFontSizeMultiplier={LABEL_MAX_FONT_SCALE}
      >
        {text}
      </Text>
    </View>
  )
}

export default function TabNavigator({ route }: Props) {
  const showSwap = useFeatureGate(StatsigFeatureGates.SHOW_SWAP)
  const requestedScreen = route.params?.initialScreen ?? Screens.TabHome
  const initialScreen =
    requestedScreen === Screens.TabSwap && !showSwap ? Screens.TabHome : requestedScreen
  const { t } = useTranslation()
  // Safe-area-aware bottom padding so the tab bar never sits under the
  // system nav (Android edge-to-edge or iOS home indicator).
  const insets = useSafeAreaInsets()
  const bottomSpace = insets.bottom > 0 ? insets.bottom : TAB_BAR_MIN_BOTTOM_SPACE

  return (
    <Tab.Navigator
      initialRouteName={initialScreen}
      screenOptions={{
        headerShown: true,
        headerShadowVisible: false,
        headerTitleAllowFontScaling: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.gray3,
        tabBarItemStyle: styles.tabBarItem,
        tabBarAllowFontScaling: false,
        tabBarIcon: () => null,
        // The icon is drawn inside TabLabel. Without this the library still
        // reserves its own empty icon box above the label, pushing the label
        // down into the home indicator / Android system bar.
        tabBarIconStyle: styles.hiddenTabIcon,
        tabBarLabelPosition: 'below-icon',
        tabBarStyle: {
          height: TAB_BAR_BASE_HEIGHT + bottomSpace,
          borderTopWidth: 0,
          backgroundColor: Colors.white,
          paddingBottom: bottomSpace,
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarButton: (props) => (
          <Pressable
            {...props}
            android_ripple={null}
            style={[props.style, { backgroundColor: 'transparent' }]}
          />
        ),
        ...(tabHeader as NativeStackHeaderProps),
        headerStyle: {
          backgroundColor: Colors.white,
        },
      }}
    >
      <Tab.Screen
        name={Screens.TabHome}
        component={TabHome}
        options={{
          // Room under the logo so content scrolling under the header never touches it.
          headerStyle: { backgroundColor: Colors.white, paddingBottom: Spacing.Smallest8 },
          freezeOnBlur: false,
          lazy: false,
          tabBarLabel: ({ color }) => (
            <TabLabel
              text={t('bottomTabsNavigator.home.tabName')}
              icon={<HomeTab size={24} color={color} />}
              color={color}
            />
          ),
          tabBarButtonTestID: 'Tab/Home',
        }}
      />
      {showSwap && (
        <Tab.Screen
          name={Screens.TabSwap}
          component={SwapScreen}
          options={{
            headerShown: false,
            tabBarLabel: ({ color }) => (
              <TabLabel
                text={t('bottomTabsNavigator.swap.tabName')}
                icon={<SwapIcon size={24} color={color} />}
                color={color}
              />
            ),
            tabBarButtonTestID: 'Tab/Swap',
          }}
        />
      )}
      <Tab.Screen
        name={Screens.TabInvest}
        component={TabInvest}
        options={{
          headerTitle: t('tabInvest.title'),
          headerLeft: () => null,
          headerRight: () => null,
          tabBarLabel: ({ color }) => (
            <TabLabel
              text={t('bottomTabsNavigator.invest.tabName')}
              icon={<Grow size={24} color={color} />}
              color={color}
            />
          ),
          tabBarButtonTestID: 'Tab/Invest',
        }}
      />
      <Tab.Screen
        name={Screens.TabActivity}
        component={TabActivity}
        options={{
          headerTitle: t('bottomTabsNavigator.activity.tabName'),
          headerLeft: () => null,
          headerRight: () => null,
          tabBarLabel: ({ color }) => (
            <TabLabel
              text={t('bottomTabsNavigator.activity.tabName')}
              icon={<Activity color={color} />}
              color={color}
            />
          ),
          tabBarButtonTestID: 'Tab/Activity',
        }}
      />
    </Tab.Navigator>
  )
}

const styles = StyleSheet.create({
  hiddenTabIcon: {
    display: 'none',
  },
  tabBarItem: {
    flex: 1,
    paddingHorizontal: 0,
    marginHorizontal: 0,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  tabLabel: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 4,
    paddingTop: 8,
    minWidth: 64,
  },
  tabIcon: {
    height: 28,
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: {
    ...typeScale.labelSemiBoldXSmall,
    lineHeight: 14,
  },
})
