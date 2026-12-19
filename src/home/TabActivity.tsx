import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect } from 'react'
import { RefreshControl, RefreshControlProps, SectionList, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppState } from 'src/app/actions'
import { appStateSelector } from 'src/app/selectors'
import { useDepositArrivalCheck } from 'src/bridgeramp/useDepositArrivalCheck'
import { refreshAllBalances } from 'src/home/actions'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import HeaderQuickActions from 'src/home/HeaderQuickActions'
import TransactionFeed from 'src/transactions/feed/TransactionFeed'

const AnimatedSectionList = Animated.createAnimatedComponent(SectionList)

type Props = NativeStackScreenProps<StackParamList, Screens.TabActivity>

function TabActivity(_props: Props) {
  const appState = useSelector(appStateSelector)
  const isLoading = useSelector((state) => state.home.loading)

  const insets = useSafeAreaInsets()

  const dispatch = useDispatch()
  useDepositArrivalCheck()

  // Scroll Aware Header
  const scrollPosition = useSharedValue(0)

  const handleScroll = useAnimatedScrollHandler((event) => {
    scrollPosition.value = event.contentOffset.y
  })

  useEffect(() => {
    if (appState === AppState.Active) {
      dispatch(refreshAllBalances())
    }
  }, [])

  const onRefresh = async () => {
    dispatch(refreshAllBalances())
  }

  const keyExtractor = (_item: any, index: number) => {
    return index.toString()
  }

  const refresh: React.ReactElement<RefreshControlProps> = (
    <RefreshControl refreshing={isLoading} onRefresh={onRefresh} colors={[colors.primary]} />
  ) as React.ReactElement<RefreshControlProps>

  const transactionFeedSection = {
    data: [{}],
    renderItem: () => <TransactionFeed key={'TransactionList'} />,
  }

  const sections = [transactionFeedSection]

  return (
    <SafeAreaView testID="TabActivity" edges={[]} style={{ flex: 1 }}>
      <AnimatedSectionList
        // Workaround iOS setting an incorrect automatic inset at the top
        scrollIndicatorInsets={{ top: 0.01 }}
        scrollEventThrottle={16}
        onScroll={handleScroll}
        refreshControl={refresh}
        onRefresh={onRefresh}
        refreshing={isLoading}
        // set height so that the list scrolls correctly when the content is
        // smaller than the screen.
        contentContainerStyle={{ marginBottom: insets.bottom }}
        sections={sections}
        // The four quick actions lived in the shared tab header; they stay reachable here.
        ListHeaderComponent={
          <View style={styles.quickActions}>
            <HeaderQuickActions />
          </View>
        }
        keyExtractor={keyExtractor}
        testID="TabActivity/SectionList"
      />
    </SafeAreaView>
  )
}

export default TabActivity

const styles = StyleSheet.create({
  quickActions: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Smallest8,
  },
})
