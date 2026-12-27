import BigNumber from 'bignumber.js'
import type { TFunction } from 'i18next'
import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import BottomSheet, { BottomSheetModalRefType } from 'src/components/BottomSheet'
import Button, { BtnSizes, BtnTypes } from 'src/components/Button'
import InLineNotification, { NotificationVariant } from 'src/components/InLineNotification'
import Touchable from 'src/components/Touchable'
import CheckBox from 'src/icons/ui/CheckBox'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { exchangeAmountLabel } from 'src/swap/exchangeFormat'
import { LossOffer } from 'src/swap/quoteGuards'
import type { PesosUnavailableHint } from 'src/swap/useSwapFlow'
import { TokenBalance } from 'src/tokens/slice'

type SideToken = Pick<TokenBalance, 'tokenId' | 'symbol'> | undefined

export function lossAmountLabel(offer: LossOffer, sellToken: SideToken, buyToken: SideToken) {
  const token = offer.side === 'sell' ? sellToken : buyToken
  return exchangeAmountLabel(token, offer.amount)
}

export function lossPercentLabel(offer: LossOffer) {
  return new BigNumber(offer.percent).toFormat()
}

// While the offer has no quote behind it yet, the review still shows what the
// person gets and what it costs, from the offer itself.
export function offerCostLabel(
  t: TFunction,
  offer: LossOffer,
  sellToken: SideToken,
  buyToken: SideToken
) {
  return t('swapFlow.review.priceCostValue', {
    percent: new BigNumber(offer.percent).toFormat(1),
    amount: lossAmountLabel(offer, sellToken, buyToken),
  })
}

// The short notice under the review title.
export function LossNotice({
  offer,
  changed,
  sellToken,
  buyToken,
  testID,
}: {
  offer: LossOffer
  changed: boolean
  sellToken: SideToken
  buyToken: SideToken
  testID: string
}) {
  const { t } = useTranslation()
  const values = {
    amount: lossAmountLabel(offer, sellToken, buyToken),
    percent: lossPercentLabel(offer),
  }
  return (
    <InLineNotification
      variant={NotificationVariant.Warning}
      title={t(changed ? 'swapFlow.loss.changed' : 'swapFlow.loss.notice', values)}
      description={null}
      testID={testID}
    />
  )
}

// The checkbox above the review button and its sheet. Only "Acepto la
// pérdida" ticks it; any other way out of the sheet leaves it unticked.
export function LossCheck({
  offer,
  accepted,
  sellToken,
  buyToken,
  pesos,
  tryUpTo,
  onAccept,
  onUnaccept,
  testID,
}: {
  offer: LossOffer
  accepted: boolean
  sellToken: SideToken
  buyToken: SideToken
  pesos?: PesosUnavailableHint
  tryUpTo?: { label: string; onPress(): void }
  onAccept(offer: LossOffer): void
  onUnaccept(): void
  testID: string
}) {
  const { t } = useTranslation()
  const sheetRef = useRef<BottomSheetModalRefType>(null)
  const amount = lossAmountLabel(offer, sellToken, buyToken)

  const onPressCheck = () => {
    if (accepted) onUnaccept()
    else sheetRef.current?.snapToIndex(0)
  }

  return (
    <>
      <Touchable
        onPress={onPressCheck}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: accepted }}
        testID={`${testID}/Check`}
      >
        <View style={styles.checkRow}>
          <CheckBox checked={accepted} checkedColor={Colors.primary} testID={`${testID}/Box`} />
          <Text style={styles.checkLabel}>{t('swapFlow.loss.check', { amount })}</Text>
        </View>
      </Touchable>
      <BottomSheet
        forwardedRef={sheetRef}
        title={t('swapFlow.loss.sheetTitle', { amount, percent: lossPercentLabel(offer) })}
        testId={`${testID}/Sheet`}
      >
        <View style={styles.sheetBody}>
          <Text style={styles.sheetText}>{t('swapFlow.loss.sheetWait')}</Text>
          {pesos === 'tryDollars' && (
            <Text style={styles.sheetText}>{t('pesosUnavailable.tryDollars')}</Text>
          )}
          {tryUpTo && (
            <Touchable
              onPress={() => {
                sheetRef.current?.close()
                tryUpTo.onPress()
              }}
              accessibilityRole="button"
              testID={`${testID}/TryUpTo`}
            >
              <Text style={styles.link}>{tryUpTo.label}</Text>
            </Touchable>
          )}
          <View style={styles.buttons}>
            <Button
              text={t('swapFlow.loss.accept')}
              onPress={() => {
                onAccept(offer)
                sheetRef.current?.close()
              }}
              size={BtnSizes.FULL}
              testID={`${testID}/Accept`}
            />
            <Button
              text={t('swapFlow.loss.back')}
              onPress={() => sheetRef.current?.close()}
              type={BtnTypes.SECONDARY}
              size={BtnSizes.FULL}
              testID={`${testID}/Back`}
            />
          </View>
        </View>
      </BottomSheet>
    </>
  )
}

const styles = StyleSheet.create({
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Small12,
    minHeight: 44,
  },
  checkLabel: {
    ...typeScale.bodyMedium,
    color: Colors.black,
    flex: 1,
  },
  sheetBody: {
    gap: Spacing.Regular16,
  },
  sheetText: {
    ...typeScale.bodyMedium,
    color: Colors.black,
  },
  link: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.primary,
  },
  buttons: {
    gap: Spacing.Smallest8,
    marginTop: Spacing.Smallest8,
  },
})
