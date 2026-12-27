import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, RefreshControlProps, SectionList, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { HomeEvents } from 'src/analytics/Events'
import { AppState } from 'src/app/actions'
import { appStateSelector } from 'src/app/selectors'
import { useDepositArrivalCheck } from 'src/bridgeramp/useDepositArrivalCheck'
import OfflineBar from 'src/components/OfflineBar'
import FilterChipsCarousel, { BooleanFilterChip } from 'src/components/FilterChipsCarousel'
import { ACTIVITY_FILTERS, ActivityFilterId } from 'src/home/activityFilters'
import { refreshAllBalances } from 'src/home/actions'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import InProgressBlock from 'src/home/InProgressBlock'
import { useInProgressItems } from 'src/home/useInProgressItems'
import TextButton from 'src/components/TextButton'
import { navigate } from 'src/navigator/NavigationService'
import TransactionFeed from 'src/transactions/feed/TransactionFeed'

const AnimatedSectionList = Animated.createAnimatedComponent(SectionList)

type Props = NativeStackScreenProps<StackParamList, Screens.TabActivity>

function TabActivity(_props: Props) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<ActivityFilterId>('all')
  const chips: BooleanFilterChip<unknown>[] = ACTIVITY_FILTERS.map((id) => ({
    id,
    name: t(`activityTab.filter.${id}`),
    isSelected: filter === id,
    filterFn: () => true,
  }))
  const onSelectChip = (chip: { id: string }) => {
    // Tapping the selected chip goes back to Todos.
    const next = chip.id === filter ? 'all' : (chip.id as ActivityFilterId)
    AppAnalytics.track(HomeEvents.activity_filter_changed, { filter: next })
    setFilter(next)
  }
  const appState = useSelector(appStateSelector)
  const inProgressItems = useInProgressItems()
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
    renderItem: () => (
      <TransactionFeed key={'TransactionList'} filter={filter} onShowAll={() => setFilter('all')} />
    ),
  }

  const sections = [transactionFeedSection]

  return (
    <SafeAreaView testID="TabActivity" edges={[]} style={{ flex: 1 }}>
      <OfflineBar testID="TabActivity" />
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
        // Pending orders and payments on top, then the whole history.
        ListHeaderComponent={
          <View style={styles.header}>
            <InProgressBlock
              items={inProgressItems}
              showSeeAll={false}
              testID="TabActivity/InProgress"
            />
            <TextButton
              onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
              style={styles.allOrders}
              testID="TabActivity/AllOrders"
            >
              {t('rampOrders.seeAll')}
            </TextButton>
            <FilterChipsCarousel
              chips={chips}
              onSelectChip={onSelectChip}
              style={styles.chips}
              contentContainerStyle={styles.chipsContent}
            />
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
  header: {
    paddingHorizontal: Spacing.Regular16,
    paddingTop: Spacing.Regular16,
    paddingBottom: Spacing.Smallest8,
  },
  allOrders: {
    alignSelf: 'flex-start',
    marginTop: Spacing.Smallest8,
  },
  chips: {
    marginTop: Spacing.Regular16,
    marginHorizontal: -Spacing.Regular16,
  },
  chipsContent: {
    paddingHorizontal: Spacing.Regular16,
  },
})
