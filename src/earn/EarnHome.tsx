import { NativeStackScreenProps } from '@react-navigation/native-stack'
import BigNumber from 'bignumber.js'
import { TFunction } from 'i18next'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarnEvents } from 'src/analytics/Events'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import { InLineNotification, NotificationVariant } from 'src/components/InLineNotification'
import SegmentedControl from 'src/components/SegmentedControl'
import SkeletonPlaceholder from 'src/components/SkeletonPlaceholder'
import StateCard from 'src/components/StateCard'
import StickyCtaBottom from 'src/components/StickyCtaBottom'
import TextButton from 'src/components/TextButton'
import TokenIcon from 'src/components/TokenIcon'
import { copBalanceLabel, copLabel, usdBalanceLabel, usdLabel } from 'src/bridgeramp/display'
import InvestmentRow from 'src/earn/components/InvestmentRow'
import RulesSteps from 'src/earn/components/RulesSteps'
import {
  FLEXIBLE_CATEGORY,
  daysUntil,
  formatRate,
  nextExit,
  copOrDash,
  positionValue,
  usdToCop,
} from 'src/earn/investments'
import { catalogueFreeWindowSecs } from 'src/earn/neeru/configSelectors'
import { useRefreshPositionsOnReturn } from 'src/earn/neeru/useRefreshPositionsOnReturn'
import { investmentProvider } from 'src/earn/providers'
import { fetchCatalogueStart } from 'src/earn/neeru/configSlice'
import { PlazoRowStatus } from 'src/earn/neeru/PlazoParts'
import { plazoState } from 'src/earn/neeru/plazoState'
import { fetchPositionsStart as fetchNeeruPositionsStart } from 'src/earn/neeru/slice'
import { NeeruIndividualPosition } from 'src/earn/neeru/types'
import { EarnTabType } from 'src/earn/types'
import {
  DollarFund,
  MarranitoStake,
  PesosTerm,
  investmentTotals,
  isPoolOffered,
  useDollarFunds,
  useEarnPools,
  useMarranitoStakes,
  useNeeruHoldings,
  usePesosTerms,
} from 'src/earn/useInvestments'
import { navigateToDeposit } from 'src/fiatExchanges/rampEntry'
import { refreshAllBalances } from 'src/home/actions'
import Grow from 'src/icons/tab-home/Grow'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { refreshPositions } from 'src/positions/actions'
import { positionsStatusSelector } from 'src/positions/selectors'
import { EarnPosition } from 'src/positions/types'
import { useDispatch, useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { useCOPm, useDollarUsdBalance } from 'src/tokens/hooks'
import { tokensByIdSelector } from 'src/tokens/selectors'
import { openUrl } from 'src/app/actions'
import { blockExplorerUrls } from 'src/web3/networkConfig'
import { NetworkId } from 'src/transactions/types'
import { formatDayMonthYear } from 'src/utils/time'
import { walletAddressSelector } from 'src/web3/selectors'
import { formatEther } from 'viem'

type Props = NativeStackScreenProps<StackParamList, Screens.EarnHome>

function openPesosTerm(term: PesosTerm) {
  AppAnalytics.track(EarnEvents.earn_pool_card_press, {
    poolId: term.pool.positionId,
    depositTokenId: term.pool.dataProps.depositTokenId,
    networkId: term.pool.networkId,
    poolAmount: term.pool.balance,
    providerId: term.pool.appId,
  })
  if (term.positions.length === 1) {
    navigate(Screens.NeeruManagePosition, { position: term.positions[0], pool: term.pool })
    return
  }
  navigate(Screens.NeeruVaultDetail, { pool: term.pool })
}

function openDollarFund(fund: DollarFund) {
  AppAnalytics.track(EarnEvents.earn_pool_card_press, {
    poolId: fund.pool.positionId,
    depositTokenId: fund.pool.dataProps.depositTokenId,
    networkId: fund.pool.networkId,
    poolAmount: fund.pool.balance,
    providerId: fund.pool.appId,
  })
  navigate(Screens.EarnPoolInfoScreen, { pool: fund.pool })
}

function SkeletonRows({ label }: { label: string }) {
  return (
    <View accessible accessibilityLabel={label} testID="EarnHome/Loading">
      <Text style={styles.loadingLine}>{label}</Text>
      <SkeletonPlaceholder
        borderRadius={8}
        backgroundColor={Colors.gray2}
        highlightColor={Colors.white}
      >
        <View>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={styles.skeletonRow}>
              <View style={styles.skeletonIcon} />
              <View style={styles.skeletonText}>
                <View style={styles.skeletonBarLong} />
                <View style={styles.skeletonBarShort} />
              </View>
            </View>
          ))}
        </View>
      </SkeletonPlaceholder>
    </View>
  )
}

export default function EarnHome({ navigation, route }: Props) {
  const { t, i18n } = useTranslation()
  const dispatch = useDispatch()

  const activeTab = route.params?.activeEarnTab ?? EarnTabType.AllPools
  const setTab = useCallback(
    (tab: EarnTabType) => navigation.setParams({ activeEarnTab: tab }),
    [navigation]
  )

  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: t('earnFlow.hub.title') })
  }, [navigation, t])

  const pools = useEarnPools()
  const positionsStatus = useSelector(positionsStatusSelector)

  const { pendingDeposits, settledPositions, closingPosition } = useNeeruHoldings()

  const pesosTerms = usePesosTerms(pools, settledPositions)
  const dollarFunds = useDollarFunds(pools)

  const copm = useCOPm()
  const dollarBalanceUsd = useDollarUsdBalance()
  const walletEmpty = !copm?.balance?.gt(0) && !dollarBalanceUsd.gt(0)

  const walletAddress = useSelector(walletAddressSelector)
  const { stakes, stakesError, stakesKnown, stakesLoading, loadStakes } = useMarranitoStakes()

  useEffect(() => {
    if (walletAddress) {
      dispatch(fetchNeeruPositionsStart())
    }
    dispatch(fetchCatalogueStart())
  }, [walletAddress, dispatch])

  const [refreshing, setRefreshing] = useState(false)
  const onRefresh = useCallback(() => {
    setRefreshing(true)
    dispatch(refreshAllBalances())
    if (walletAddress) dispatch(fetchNeeruPositionsStart())
    loadStakes()
    setRefreshing(false)
  }, [dispatch, walletAddress, loadStakes])

  const onRetry = () => {
    AppAnalytics.track(EarnEvents.earn_home_error_try_again)
    dispatch(refreshPositions())
    dispatch(fetchNeeruPositionsStart())
    dispatch(fetchCatalogueStart())
  }

  const learnMoreRef = useRef<BottomSheetModalRefType>(null)
  const onPressLearnMore = () => {
    AppAnalytics.track(EarnEvents.earn_home_learn_more_press)
    learnMoreRef.current?.snapToIndex(0)
  }

  const loading =
    pools.length === 0 && (positionsStatus === 'loading' || positionsStatus === 'idle')
  const failed = !loading && pools.length === 0

  const segmented = (
    <SegmentedControl
      values={[t('earnFlow.hub.tabAvailable'), t('assets.yourInvestments')]}
      selectedIndex={activeTab}
      onChange={(_, index) => setTab(index as EarnTabType)}
    />
  )

  let body: React.ReactNode
  let footer: React.ReactNode = null
  if (loading) {
    body = <SkeletonRows label={t('earnFlow.hub.loading')} />
  } else if (failed) {
    body = (
      <StateCard
        variant="error"
        title={t('earnFlow.home.errorTitle')}
        subtitle={t('earnFlow.home.errorDescription')}
        testID="EarnHome/Error"
      />
    )
    footer = (
      <Button
        text={t('common.retry')}
        onPress={onRetry}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        testID="EarnHome/Retry"
      />
    )
  } else if (activeTab === EarnTabType.AllPools) {
    body = (
      <AvailableTab
        pesosTerms={pesosTerms.filter((term) => isPoolOffered(term.pool))}
        dollarFunds={dollarFunds.filter((fund) => isPoolOffered(fund.pool))}
        walletEmpty={walletEmpty}
        walletBalance={copBalanceLabel(
          new BigNumber(copm?.balance ?? 0).plus(usdToCop(dollarBalanceUsd, copm) ?? 0)
        )}
        onPressLearnMore={onPressLearnMore}
      />
    )
    if (walletEmpty) {
      footer = (
        <>
          <Button
            text={t('rampProviders.onramp.title')}
            onPress={navigateToDeposit}
            type={BtnTypes.PRIMARY}
            size={BtnSizes.FULL}
            testID="EarnHome/Recharge"
          />
          <Button
            text={t('homeActions.receive')}
            onPress={() => navigate(Screens.QRNavigator, { screen: Screens.QRCode })}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="EarnHome/Receive"
          />
        </>
      )
    }
  } else {
    const hasHoldings =
      pesosTerms.some((term) => term.positions.length > 0) ||
      dollarFunds.some((fund) => fund.balanceUsd.gt(0)) ||
      stakes.length > 0 ||
      pendingDeposits.length > 0 ||
      !!closingPosition
    body = hasHoldings ? (
      <HoldingsTab
        pesosTerms={pesosTerms}
        dollarFunds={dollarFunds}
        stakes={stakes}
        stakesError={stakesError}
        stakesKnown={stakesKnown}
        stakesLoading={stakesLoading}
        pendingDeposits={pendingDeposits}
        closingPosition={closingPosition}
        onWithdrawStake={(index) =>
          navigate(Screens.MarranitoWithdrawReview, { stakeIndex: index })
        }
        nowSeconds={Math.floor(Date.now() / 1000)}
        formatDate={(ts) => formatDayMonthYear(ts * 1000, i18n)}
      />
    ) : (
      <StateCard
        variant="info"
        icon={<Grow size={32} />}
        title={t('earnFlow.home.noPoolsTitle')}
        subtitle={t('earnFlow.home.noPoolsDescription')}
        testID="EarnHome/NoInvestments"
      />
    )
    footer = (
      <Button
        text={hasHoldings ? t('earnFlow.hub.investMore') : t('earnFlow.hub.seeAvailable')}
        onPress={() => setTab(EarnTabType.AllPools)}
        type={BtnTypes.PRIMARY}
        size={BtnSizes.FULL}
        testID="EarnHome/InvestMore"
      />
    )
  }

  return (
    <View style={styles.container} testID="EarnScreen">
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={Colors.primary}
          />
        }
      >
        {segmented}
        {body}
      </ScrollView>
      {footer && <StickyCtaBottom>{footer}</StickyCtaBottom>}
      <BottomSheet
        forwardedRef={learnMoreRef}
        title={t('earnFlow.home.learnMoreBottomSheet.bottomSheetTitle')}
        testId="Earn/Home/LearnMoreBottomSheet"
        titleStyle={styles.sheetTitle}
      >
        <View style={styles.sheetBody}>
          <RulesSteps
            rules={[
              t('earnFlow.hub.learn.step1'),
              t('earnFlow.hub.learn.step2'),
              t('earnFlow.hub.learn.step3'),
            ]}
          />
          <Button
            text={t('earnFlow.poolInfoScreen.infoBottomSheet.gotIt')}
            onPress={() => learnMoreRef.current?.close()}
            type={BtnTypes.SECONDARY}
            size={BtnSizes.FULL}
            testID="Earn/Home/LearnMoreBottomSheet/GotIt"
          />
        </View>
      </BottomSheet>
    </View>
  )
}

function AvailableTab({
  pesosTerms,
  dollarFunds,
  walletEmpty,
  walletBalance,
  onPressLearnMore,
}: {
  pesosTerms: PesosTerm[]
  dollarFunds: DollarFund[]
  walletEmpty: boolean
  walletBalance: string
  onPressLearnMore: () => void
}) {
  const { t } = useTranslation()
  const copm = useCOPm()
  if (pesosTerms.length === 0 && dollarFunds.length === 0) {
    return (
      <StateCard
        variant="info"
        icon={<Grow size={32} />}
        title={t('earnFlow.hub.noneOfferedTitle')}
        subtitle={t('earnFlow.hub.noneOfferedBody')}
        testID="EarnHome/NoneOffered"
      />
    )
  }
  return (
    <View style={styles.section} testID="EarnHome/Available">
      {walletEmpty && (
        <InLineNotification
          variant={NotificationVariant.Info}
          title={t('earnFlow.hub.emptyWalletTitle')}
          description={t('earnFlow.hub.emptyWalletBody', { amount: walletBalance })}
          testID="EarnHome/EmptyWallet"
        />
      )}
      <Text style={styles.heading}>{t('earnFlow.hub.question')}</Text>
      {pesosTerms.length > 0 && (
        <View>
          <Text style={styles.sectionLabel}>{t('earnFlow.hub.sectionPesos')}</Text>
          {pesosTerms.map((term) => {
            const rate =
              term.rate !== null
                ? t('earnFlow.poolCard.percentageEa', { percentage: formatRate(term.rate) })
                : undefined
            const holding =
              !walletEmpty && term.positions.length > 0
                ? copOrDash(term.total, copBalanceLabel)
                : undefined
            const provider = providerLabel(t, term.pool)
            return (
              <InvestmentRow
                key={term.categoryId}
                variant="product"
                icon={copm ? <TokenIcon token={copm} /> : null}
                title={term.label}
                rate={rate}
                provider={provider}
                holdingLabel={t('earnFlow.hub.youHave')}
                holdingAmount={holding}
                onPress={() => openPesosTerm(term)}
                accessibilityLabel={[
                  term.label,
                  rate,
                  provider,
                  holding && `${t('earnFlow.hub.youHave')} ${holding}`,
                ]
                  .filter(Boolean)
                  .join(', ')}
                testID={`EarnHome/Term/${term.categoryId}`}
              />
            )
          })}
        </View>
      )}
      {dollarFunds.length > 0 && (
        <View>
          <Text style={styles.sectionLabel}>{t('earnFlow.hub.sectionDollars')}</Text>
          {dollarFunds.map((fund) => {
            const rate = t('earnFlow.poolCard.percentageEa', { percentage: formatRate(fund.rate) })
            const holding =
              !walletEmpty && fund.balanceUsd.gt(0) ? usdBalanceLabel(fund.balanceUsd) : undefined
            const provider = providerLabel(t, fund.pool)
            return (
              <InvestmentRow
                key={fund.pool.positionId}
                variant="product"
                icon={<DollarIcon pool={fund.pool} />}
                title={fund.label}
                rate={rate}
                provider={provider}
                holdingLabel={t('earnFlow.hub.youHave')}
                holdingAmount={holding}
                onPress={() => openDollarFund(fund)}
                accessibilityLabel={[
                  fund.label,
                  rate,
                  provider,
                  holding && `${t('earnFlow.hub.youHave')} ${holding}`,
                ]
                  .filter(Boolean)
                  .join(', ')}
                testID={`EarnHome/Fund/${fund.pool.positionId}`}
              />
            )
          })}
        </View>
      )}
      <TextButton onPress={onPressLearnMore} style={styles.learnMore} testID="LearnMoreCta">
        {t('earnFlow.hub.howItWorks')}
      </TextButton>
    </View>
  )
}

function providerLabel(t: TFunction, pool: EarnPosition) {
  const provider = investmentProvider(pool)
  return provider ? t('earnFlow.intro.byProvider', { provider: provider.name }) : undefined
}

function DollarIcon({ pool }: { pool: EarnPosition }) {
  const token = useSelector(
    (state) => tokensByIdSelector(state, [pool.networkId])[pool.dataProps.depositTokenId]
  )
  return token ? <TokenIcon token={token} /> : null
}

function DollarHoldingRow({ fund }: { fund: DollarFund }) {
  const copm = useCOPm()
  const local = usdToCop(fund.balanceUsd, copm)
  return (
    <InvestmentRow
      variant="holding"
      icon={<DollarIcon pool={fund.pool} />}
      title={fund.label}
      amount={usdBalanceLabel(fund.balanceUsd)}
      detail={local ? `≈ ${copBalanceLabel(local)}` : undefined}
      earned={fund.earnedUsd?.gt(0) ? `+${usdLabel(fund.earnedUsd)}` : undefined}
      onPress={() => openDollarFund(fund)}
      accessibilityLabel={`${fund.label}, ${usdBalanceLabel(fund.balanceUsd)}`}
      testID={`EarnHome/Holding/Fund/${fund.pool.positionId}`}
    />
  )
}

function HoldingsTab({
  pesosTerms,
  dollarFunds,
  stakes,
  stakesError,
  stakesKnown,
  stakesLoading,
  pendingDeposits,
  closingPosition,
  onWithdrawStake,
  nowSeconds,
  formatDate,
}: {
  pesosTerms: PesosTerm[]
  dollarFunds: DollarFund[]
  stakes: MarranitoStake[]
  stakesError: boolean
  stakesKnown: boolean
  stakesLoading: boolean
  pendingDeposits: NeeruIndividualPosition[]
  closingPosition?: NeeruIndividualPosition
  onWithdrawStake: (index: number) => void
  nowSeconds: number
  formatDate: (ts: number) => string
}) {
  const catalogue = useSelector((state) => state.neeruConfig.catalogue)
  const { t } = useTranslation()
  const dispatch = useDispatch()
  const copm = useCOPm()

  const heldTerms = pesosTerms.filter((term) => term.positions.length > 0)
  const heldFunds = dollarFunds.filter((fund) => fund.balanceUsd.gt(0))
  useRefreshPositionsOnReturn(
    heldTerms
      .flatMap((term) => term.positions)
      .map(
        (p) =>
          `${nowSeconds >= p.endTs ? 1 : 0}${p.freeUntilTs !== undefined && nowSeconds >= p.freeUntilTs ? 1 : 0}`
      )
      .join('')
  )
  const { total, earned } = investmentTotals({
    pesosTerms,
    dollarFunds,
    stakes,
    stakesKnown,
    copm,
  })

  const allHeld = heldTerms.flatMap((term) => term.positions)
  const next = nextExit(allHeld, nowSeconds)
  const nextTerm = next ? heldTerms.find((term) => term.categoryId === next.category) : undefined

  let totalSubLine: string
  if (pendingDeposits.length > 0) totalSubLine = t('earnFlow.hub.excludingPendingDeposit')
  else if (closingPosition) totalSubLine = t('earnFlow.hub.excludingPendingWithdraw')
  else totalSubLine = t('earnFlow.hub.totalEarned', { amount: earned ? copLabel(earned) : '--' })

  const refresh = () => dispatch(fetchNeeruPositionsStart())
  const closingTerm = closingPosition
    ? pesosTerms.find((term) => term.categoryId === closingPosition.category)
    : undefined
  const icon = copm ? <TokenIcon token={copm} /> : null

  return (
    <View style={styles.section} testID="EarnHome/Holdings">
      <View style={styles.totalCard} testID="EarnHome/Total">
        <Text style={styles.totalLabel}>{t('earnFlow.hub.totalInvested')}</Text>
        {!total && stakesLoading ? (
          <View testID="EarnHome/Total/Loading">
            <SkeletonPlaceholder
              borderRadius={8}
              backgroundColor={Colors.gray2}
              highlightColor={Colors.white}
            >
              <View style={styles.totalSkeleton} />
            </SkeletonPlaceholder>
          </View>
        ) : (
          <Text style={styles.totalAmount} numberOfLines={1} adjustsFontSizeToFit>
            {total ? copBalanceLabel(total) : '--'}
          </Text>
        )}
        <Text
          style={
            pendingDeposits.length > 0 || closingPosition ? styles.totalSub : styles.totalEarned
          }
          testID="EarnHome/Total/Sub"
        >
          {totalSubLine}
        </Text>
        {next && nextTerm && (
          <>
            <View style={styles.divider} />
            <View style={styles.nextRow} testID="EarnHome/NextExit">
              <Text style={styles.nextLabel}>{t('earnFlow.hub.nextExit')}</Text>
              <View style={styles.nextValue}>
                <Text style={styles.nextDate}>{formatDate(next.endTs)}</Text>
                <Text style={styles.nextSub}>
                  {t('earnFlow.hub.nextExitSub', {
                    term: nextTerm.label,
                    count: daysUntil(next.endTs, nowSeconds),
                  })}
                </Text>
              </View>
            </View>
          </>
        )}
      </View>

      {(heldTerms.length > 0 || pendingDeposits.length > 0 || !!closingPosition) && (
        <View>
          <Text style={styles.sectionLabel}>{t('earnFlow.hub.sectionPesos')}</Text>
          {pendingDeposits.map((position) => {
            const term = pesosTerms.find((x) => x.categoryId === position.category)
            return (
              <View key={position.depositTxHash} testID="EarnHome/PendingDeposit">
                <InvestmentRow
                  variant="holding"
                  icon={icon}
                  title={term?.label ?? ''}
                  amount={copOrDash(positionValue(position), copBalanceLabel)}
                  detail={t('earnFlow.hub.todaysDeposit')}
                  pill={t('earnFlow.hub.pending')}
                  testID={`EarnHome/Pending/${position.depositTxHash}`}
                />
                {position.staleOptimistic && (
                  <Text style={styles.staleNote}>
                    {t('neeruVaults.positionRow.optimisticTakingLong')}
                  </Text>
                )}
                <View style={styles.pendingActions}>
                  <TextButton
                    onPress={refresh}
                    style={styles.pendingAction}
                    testID="EarnHome/Pending/Refresh"
                  >
                    {t('update')}
                  </TextButton>
                  <TextButton
                    onPress={() =>
                      dispatch(
                        openUrl(
                          `${blockExplorerUrls[NetworkId['celo-mainnet']].baseTxUrl}${position.depositTxHash}`,
                          true
                        )
                      )
                    }
                    style={styles.pendingAction}
                    testID="EarnHome/Pending/Explorer"
                  >
                    {t('transactionSuccess.viewOnExplorer')}
                  </TextButton>
                </View>
              </View>
            )
          })}
          {closingPosition && (
            <View testID="EarnHome/PendingWithdraw">
              <InvestmentRow
                variant="holding"
                icon={icon}
                title={t('earnFlow.hub.withdrawRowTitle', { term: closingTerm?.label ?? '' })}
                amount={
                  closingPosition.currentPayoutIfClosed?.total != null
                    ? copBalanceLabel(closingPosition.currentPayoutIfClosed.total)
                    : '--'
                }
                detail={t('earnFlow.hub.goesToPesos')}
                pill={t('earnFlow.hub.pending')}
                testID="EarnHome/Pending/Withdraw"
              />
              <View style={styles.pendingActions}>
                <TextButton
                  onPress={refresh}
                  style={styles.pendingAction}
                  testID="EarnHome/PendingWithdraw/Refresh"
                >
                  {t('update')}
                </TextButton>
              </View>
            </View>
          )}
          {heldTerms.map((term) => {
            let detail: string | undefined
            let footer: React.ReactNode
            if (term.positions.length > 1) {
              detail = t('earnFlow.hub.countInvestments', { count: term.positions.length })
            } else if (term.categoryId === FLEXIBLE_CATEGORY) {
              detail = t('earnFlow.plazo.flexRow')
            } else {
              footer = (
                <PlazoRowStatus
                  state={plazoState(
                    term.positions[0],
                    nowSeconds,
                    catalogueFreeWindowSecs(catalogue, term.categoryId)
                  )}
                  testID={`EarnHome/Holding/Term/${term.categoryId}/plazo`}
                />
              )
            }
            const byProvider = providerLabel(t, term.pool)
            return (
              <InvestmentRow
                key={term.categoryId}
                variant="holding"
                icon={icon}
                title={term.label}
                amount={copOrDash(term.total, copBalanceLabel)}
                detail={detail}
                earned={
                  term.earned?.gt(0)
                    ? t('earnFlow.plazo.earnedShort', { amount: copLabel(term.earned) })
                    : undefined
                }
                provider={byProvider}
                footer={footer}
                onPress={() => openPesosTerm(term)}
                accessibilityLabel={[
                  term.label,
                  copOrDash(term.total, copBalanceLabel),
                  detail,
                  term.earned?.gt(0)
                    ? t('earnFlow.plazo.earned', { amount: copLabel(term.earned) })
                    : undefined,
                  byProvider,
                ]
                  .filter(Boolean)
                  .join(', ')}
                testID={`EarnHome/Holding/Term/${term.categoryId}`}
              />
            )
          })}
        </View>
      )}

      {heldFunds.length > 0 && (
        <View>
          <Text style={styles.sectionLabel}>{t('earnFlow.hub.sectionDollars')}</Text>
          {heldFunds.map((fund) => (
            <DollarHoldingRow key={fund.pool.positionId} fund={fund} />
          ))}
        </View>
      )}

      {stakesError && (
        <InLineNotification
          variant={NotificationVariant.Error}
          description={t('earnFlow.staking.errorLoadingStakes')}
          testID="EarnHome/StakesError"
        />
      )}
      {stakes.length > 0 && (
        <View>
          {stakes.map((stake) => {
            const ended = Number(stake.endTime) <= nowSeconds
            return (
              <InvestmentRow
                key={stake.index}
                variant="holding"
                icon={icon}
                title={t('earnFlow.marranito.rowTitle')}
                amount={copBalanceLabel(formatEther(stake.amount))}
                detail={
                  ended
                    ? t('earnFlow.marranito.canWithdraw')
                    : t('earnFlow.hub.exitsOn', { date: formatDate(Number(stake.endTime)) })
                }
                onPress={() => onWithdrawStake(stake.index)}
                testID={`EarnHome/Holding/Marranito/${stake.index}`}
              />
            )
          })}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.white,
  },
  content: {
    padding: Spacing.Regular16,
    gap: Spacing.Thick24,
    flexGrow: 1,
  },
  section: {
    gap: Spacing.Thick24,
  },
  loadingLine: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    textAlign: 'center',
    marginBottom: Spacing.Regular16,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    gap: Spacing.Small12,
  },
  skeletonIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  skeletonText: {
    gap: Spacing.Tiny4,
  },
  skeletonBarLong: {
    width: 160,
    height: 14,
  },
  skeletonBarShort: {
    width: 96,
    height: 12,
  },
  heading: {
    ...typeScale.titleSmall,
    color: Colors.black,
  },
  sectionLabel: {
    ...typeScale.labelSmall,
    color: Colors.gray4,
  },
  learnMore: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  totalCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.gray2,
    padding: Spacing.Regular16,
    gap: Spacing.Tiny4,
  },
  totalLabel: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  totalAmount: {
    ...typeScale.titleLarge,
    color: Colors.black,
  },
  totalSkeleton: {
    width: 160,
    height: 32,
  },
  totalEarned: {
    ...typeScale.labelSmall,
    color: Colors.successDark,
  },
  totalSub: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.gray2,
    marginVertical: Spacing.Smallest8,
  },
  nextRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.Smallest8,
  },
  nextLabel: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  nextValue: {
    alignItems: 'flex-end',
    flexShrink: 1,
  },
  nextDate: {
    ...typeScale.labelSmall,
    color: Colors.black,
  },
  nextSub: {
    ...typeScale.bodyXSmall,
    color: Colors.gray4,
  },
  staleNote: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
    marginTop: Spacing.Tiny4,
  },
  pendingActions: {
    flexDirection: 'row',
    gap: Spacing.Regular16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.gray2,
  },
  pendingAction: {
    minHeight: 44,
    justifyContent: 'center',
  },
  sheetTitle: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.black,
  },
  sheetBody: {
    gap: Spacing.Thick24,
  },
})
