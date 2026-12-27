import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, SectionList, StyleSheet, View } from 'react-native'
import { Shadow } from 'react-native-shadow-2'
import SectionHead from 'src/components/SectionHead'
import EmptyState from 'src/components/EmptyState'
import TextButton from 'src/components/TextButton'
import GetStarted from 'src/home/GetStarted'
import Activity from 'src/icons/features/Activity'
import { ActivityFilterId, matchesActivityFilter } from 'src/home/activityFilters'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import NoActivity from 'src/transactions/NoActivity'
import FeedItem from 'src/transactions/feed/FeedItem'
import { useFetchTransactions } from 'src/transactions/feed/queryHelper'
import { useActivityFeedItems } from 'src/transactions/feed/useActivityFeed'
import { TokenTransaction } from 'src/transactions/types'
import { groupFeedItemsInSections } from 'src/transactions/utils'

interface Props {
  filter?: ActivityFilterId
  onShowAll?: () => void
}

function TransactionFeed({ filter = 'all', onShowAll }: Props) {
  const { t } = useTranslation()
  const { loading, error, retry, transactions, fetchingMoreTransactions, fetchMoreTransactions } =
    useFetchTransactions()
  const { confirmed: allConfirmed, pending: allPending } = useActivityFeedItems(transactions)
  const confirmedFeedTransactions = useMemo(
    () => allConfirmed.filter((tx) => matchesActivityFilter(tx, filter)),
    [allConfirmed, filter]
  )
  const pendingTransactions = useMemo(
    () => allPending.filter((tx) => matchesActivityFilter(tx, filter)),
    [allPending, filter]
  )
  const hasAnyMovement = allConfirmed.length > 0 || allPending.length > 0

  const showGetStarted = false
  const showUKCompliantVariant = false

  const sections = useMemo(() => {
    if (confirmedFeedTransactions.length === 0 && pendingTransactions.length === 0) {
      return []
    }
    return groupFeedItemsInSections(pendingTransactions, confirmedFeedTransactions, 'day')
  }, [pendingTransactions, confirmedFeedTransactions])

  function renderItem({ item: tx }: { item: TokenTransaction; index: number }) {
    return <FeedItem key={tx.transactionHash} transaction={tx} />
  }

  // Orders are read from the ramp with the PIN, so this tab never lists them: it points to
  // Mis ordenes, which asks for the PIN itself.
  if (filter === 'ramps') {
    return (
      <View style={styles.filterEmpty} testID="TransactionFeed/Orders">
        <EmptyState
          icon={<Activity color={colors.primary} />}
          title={t('activityTab.orders.title')}
          body={t('activityTab.orders.body')}
        >
          <TextButton
            onPress={() => navigate(Screens.TuCOPRampOrdersScreen)}
            testID="TransactionFeed/RampOrders"
          >
            {t('rampOrders.entry')}
          </TextButton>
        </EmptyState>
      </View>
    )
  }

  if (!sections.length && filter !== 'all' && hasAnyMovement) {
    const filterName = t(`activityTab.filterLower.${filter}`)
    return (
      <View style={styles.filterEmpty} testID="TransactionFeed/FilterEmpty">
        <EmptyState
          icon={<Activity color={colors.primary} />}
          title={t('activityTab.filterEmpty.title', { filterName })}
          body={t('activityTab.filterEmpty.body', { filterName })}
        >
          {!!onShowAll && (
            <TextButton onPress={onShowAll} testID="TransactionFeed/ShowAll">
              {t('tokenDetails.seeAll')}
            </TextButton>
          )}
        </EmptyState>
      </View>
    )
  }

  if (!sections.length) {
    return showGetStarted && !showUKCompliantVariant ? (
      <GetStarted />
    ) : (
      <NoActivity loading={loading} error={error} onRetry={retry} />
    )
  }

  return (
    <View style={styles.container}>
      <Shadow
        style={styles.shadow2}
        distance={10}
        offset={[0, 0]}
        startColor="rgba(190, 201, 255, 0.28)"
      >
        <SectionList
          renderItem={renderItem}
          renderSectionHeader={(item) => <SectionHead text={item.section.title} />}
          sections={sections}
          keyExtractor={(item) => `${item.transactionHash}-${item.timestamp.toString()}`}
          keyboardShouldPersistTaps="always"
          testID="TransactionList"
          onEndReached={() => fetchMoreTransactions()}
        />
        {fetchingMoreTransactions && (
          <View style={styles.centerContainer}>
            <ActivityIndicator style={styles.loadingIcon} size="large" color={colors.accent} />
          </View>
        )}
      </Shadow>
    </View>
  )
}

const styles = StyleSheet.create({
  filterEmpty: {
    padding: Spacing.Regular16,
  },
  loadingIcon: {
    marginVertical: Spacing.Thick24,
    height: 108,
    width: 108,
  },
  centerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: colors.white,
    paddingHorizontal: Spacing.Regular16,
    paddingVertical: Spacing.Smallest8,
    width: '100%',
  },
  shadow2: {
    width: '100%',
    backgroundColor: colors.white,
    borderRadius: Spacing.Regular16,
  },
})

export default TransactionFeed
