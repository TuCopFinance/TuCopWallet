import React, { useMemo } from 'react'
import { ActivityIndicator, SectionList, StyleSheet, View } from 'react-native'
import { Shadow } from 'react-native-shadow-2'
import SectionHead from 'src/components/SectionHead'
import GetStarted from 'src/home/GetStarted'
import colors from 'src/styles/colors'
import { Spacing } from 'src/styles/styles'
import NoActivity from 'src/transactions/NoActivity'
import FeedItem from 'src/transactions/feed/FeedItem'
import { useFetchTransactions } from 'src/transactions/feed/queryHelper'
import { useActivityFeedItems } from 'src/transactions/feed/useActivityFeed'
import { TokenTransaction } from 'src/transactions/types'
import { groupFeedItemsInSections } from 'src/transactions/utils'

function TransactionFeed() {
  const { loading, error, transactions, fetchingMoreTransactions, fetchMoreTransactions } =
    useFetchTransactions()
  const { confirmed: confirmedFeedTransactions, pending: pendingTransactions } =
    useActivityFeedItems(transactions)

  const showGetStarted = false
  const showUKCompliantVariant = false

  const sections = useMemo(() => {
    if (confirmedFeedTransactions.length === 0 && pendingTransactions.length === 0) {
      return []
    }
    return groupFeedItemsInSections(pendingTransactions, confirmedFeedTransactions)
  }, [pendingTransactions, confirmedFeedTransactions])

  function renderItem({ item: tx }: { item: TokenTransaction; index: number }) {
    return <FeedItem key={tx.transactionHash} transaction={tx} />
  }

  if (!sections.length) {
    return showGetStarted && !showUKCompliantVariant ? (
      <GetStarted />
    ) : (
      <NoActivity loading={loading} error={error} />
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
    padding: 30,
    width: '100%',
  },
  shadow2: {
    width: '100%',
    backgroundColor: colors.white,
    borderRadius: 13,
    padding: 5,
  },
})

export default TransactionFeed
