import BigNumber from 'bignumber.js'
import React, { useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  Platform,
  TextInput as RNTextInput,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
} from 'react-native'
import {
  fiatDisplayDecimals,
  formatFiatAmount,
  getNumberFormatSettings,
  normalizeTypedDecimal,
} from 'src/utils/numberFormat'
import TextInput from 'src/components/TextInput'
import MaxAmountButton from 'src/components/MaxAmountButton'
import TokenDisplay from 'src/components/TokenDisplay'
import TokenIcon, { IconSize } from 'src/components/TokenIcon'
import Touchable from 'src/components/Touchable'
import DownArrowIcon from 'src/icons/navigation/DownArrowIcon'
import SwapArrows from 'src/icons/actions/SwapArrows'
import { LocalCurrencySymbol } from 'src/localCurrency/consts'
import { getLocalCurrencySymbol, usdToLocalCurrencyRateSelector } from 'src/localCurrency/selectors'
import { useSelector } from 'src/redux/hooks'
import { type AmountEnteredIn } from 'src/send/types'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { type TokenBalance } from 'src/tokens/slice'
import {
  convertLocalToTokenAmount,
  convertTokenToLocalAmount,
  getTokenDisplayName,
} from 'src/tokens/utils'
import { parseInputAmount } from 'src/utils/parsing'

export const APPROX_SYMBOL = '≈'

const BORDER_RADIUS = 12
export const FETCH_UPDATED_TRANSACTIONS_DEBOUNCE_TIME_MS = 250

/**
 * This function formats numbers in a "1234.5678" format into the correct format according to the
 * return value of the `getNumberFormatSettings` function.
 * E.g.
 *   - With decimal "." and grouping ",": 1234.5678 -> 1,234.5678
 *   - With decimal "," and grouping ".": 1234.5678 -> 1.234,5678
 */
export function formatNumber(value: string) {
  const { decimalSeparator, groupingSeparator } = getNumberFormatSettings()
  return value
    .replace(/\B(?=(\d{3})+(?!\d))(?<!\.\d*)/g, '_')
    .replaceAll('.', decimalSeparator)
    .replaceAll('_', groupingSeparator)
}

export function unformatNumberForProcessing(value: string) {
  const { decimalSeparator, groupingSeparator } = getNumberFormatSettings()
  return value.replaceAll(groupingSeparator, '').replaceAll(decimalSeparator, '.')
}

export function roundFiatValue(value: BigNumber | null, symbol?: LocalCurrencySymbol) {
  if (!value) return ''
  // The Pesos field takes no decimals; round down so a share of the balance never exceeds it.
  if (symbol === LocalCurrencySymbol.COP) return value.integerValue(BigNumber.ROUND_DOWN).toFixed(0)
  return value.isLessThan(0.01) ? value.toPrecision(1) : value.toFixed(2)
}

/**
 * This function returns complete formatted value for a token (crypto) amount when it is being a
 * converted value (in "ExchangeAmount" element).
 */
export function getDisplayTokenAmount(bignum: BigNumber | null, token: TokenBalance) {
  const { decimalSeparator } = getNumberFormatSettings()
  if (bignum === null || bignum.isZero()) {
    return ''
  }

  if (bignum.isLessThan(0.000001)) {
    return `<0${decimalSeparator}000001 ${token.symbol}`
  }

  if (token.symbol === 'COPm') {
    return `${LocalCurrencySymbol.COP}${formatFiatAmount(bignum, LocalCurrencySymbol.COP, BigNumber.ROUND_DOWN)}`
  }

  const formattedAmount = formatNumber(bignum.decimalPlaces(6).toString())
  return `${formattedAmount} ${token.symbol}`
}

/**
 * This function returns complete formatted value for a local (fiat) amount when it is being a
 * converted value (in "ExchangeAmount" element).
 */
export function getDisplayLocalAmount(
  bignum: BigNumber | null,
  localCurrencySymbol: LocalCurrencySymbol
) {
  const { decimalSeparator } = getNumberFormatSettings()
  if (bignum === null || bignum.isZero()) {
    return ''
  }

  if (bignum.isLessThan(0.000001)) {
    return `<${localCurrencySymbol}0${decimalSeparator}000001`
  }

  if (localCurrencySymbol === LocalCurrencySymbol.COP) {
    return `${localCurrencySymbol}${formatFiatAmount(bignum, localCurrencySymbol)}`
  }

  const roundedAmount = roundFiatValue(bignum)
  const formattedAmount = formatNumber(roundedAmount.toString())
  return `${localCurrencySymbol}${formattedAmount}`
}

/**
 * This hook is only used in tandem with `TokenEnterAmount` component. It provides all the necessary
 * variables and handlers that manage "enter amount" functionality, including rate calculations.
 */
export function useEnterAmount(props: {
  token: TokenBalance
  inputRef: React.RefObject<RNTextInput>
  onHandleAmountInputChange?(amount: string): void
}) {
  const { decimalSeparator } = getNumberFormatSettings()

  /**
   * This field is formatted for processing purpose. It is a lot easier to process a number formatted
   * in a single format, rather than writing different logic for various combinations of decimal
   * and grouping separators. The format is "1234.5678".
   */
  const [amount, setAmount] = useState('')
  const [amountType, setAmountType] = useState<AmountEnteredIn>('token')

  // This should never be null, just adding a default to make TS happy
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol) ?? LocalCurrencySymbol.USD
  const usdToLocalRate = useSelector(usdToLocalCurrencyRateSelector)

  /**
   * This field includes all the necessary processed derived state. It is recalculated once whenever
   * the input amount changes. Please, add new processed/calculated values to this variable.
   *
   * This field consists of two values: token and local. Both values represent calculated values for the
   * corresponding amount type. Whenever we change token amount - we  need to recalculate both token and
   * local amounts. Each object consists of:
   *   - `bignum` - this is a BigNumber representation of the "amount" field. Necessary for easier
   *     condition checks and various processing things.
   *   - `displayAmount` - this is a read-only component-friendly value that contains all of the necessary
   *     formatting, including: grouping, decimals, token symbol/fiat sign, small amounts format. This
   *     value is only necessary to be passed to TokenEnterAmount component fields as:
   *       - `token.displayAmount` -> `tokenDisplayAmount`
   *       - `local.displayAmount` -> `localDisplayAmount`
   */
  const processedAmounts = useMemo(() => {
    if (amountType === 'token') {
      const parsedTokenAmount = amount === '' ? null : parseInputAmount(amount)

      const tokenToLocal = convertTokenToLocalAmount({
        tokenAmount: parsedTokenAmount,
        tokenInfo: props.token,
        usdToLocalRate,
      })

      return {
        token: {
          bignum: parsedTokenAmount,
          displayAmount: getDisplayTokenAmount(parsedTokenAmount, props.token),
        },
        local: {
          bignum: tokenToLocal,
          displayAmount: getDisplayLocalAmount(tokenToLocal, localCurrencySymbol),
        },
      }
    }

    /**
     * At this point, we can be sure that we are processing local (fiat) input.
     */
    const parsedLocalAmount = amount === '' ? null : parseInputAmount(amount)

    const localToToken = convertLocalToTokenAmount({
      localAmount: parsedLocalAmount,
      tokenInfo: props.token,
      usdToLocalRate,
    })

    const convertedLocalToToken =
      localToToken && localToToken.gt(0)
        ? // no group separator for token amount, round to token.decimals and strip trailing zeros
          localToToken
            .toFormat(props.token.decimals, { decimalSeparator })
            .replace(new RegExp(`[${decimalSeparator}]?0+$`), '')
        : ''

    const parsedTokenAmount = parseInputAmount(convertedLocalToToken, decimalSeparator)
    const balanceInLocal = convertTokenToLocalAmount({
      tokenAmount: props.token.balance,
      tokenInfo: props.token,
      usdToLocalRate,
    })?.decimalPlaces(2)

    const isMaxLocalAmount =
      parsedLocalAmount && balanceInLocal && balanceInLocal.eq(parsedLocalAmount)
    const tokenAmount = isMaxLocalAmount ? props.token.balance : parsedTokenAmount

    return {
      token: {
        bignum: tokenAmount,
        displayAmount: getDisplayTokenAmount(tokenAmount, props.token),
      },
      local: {
        bignum: parsedLocalAmount,
        displayAmount: getDisplayLocalAmount(parsedLocalAmount, localCurrencySymbol),
      },
    }
  }, [amount, amountType, localCurrencySymbol])

  function handleToggleAmountType() {
    const newAmountType = amountType === 'local' ? 'token' : 'local'
    setAmountType(newAmountType)
    setAmount(
      newAmountType === 'local'
        ? roundFiatValue(processedAmounts.local.bignum, localCurrencySymbol)
        : processedAmounts.token.bignum?.decimalPlaces(props.token.decimals).toString() || ''
    )
  }

  function handleAmountInputChange(val: string) {
    let value = val.startsWith(localCurrencySymbol) ? val.slice(localCurrencySymbol.length) : val
    const allowDecimals =
      amountType === 'local'
        ? localCurrencySymbol !== LocalCurrencySymbol.COP
        : props.token.symbol !== 'COPm'
    value = unformatNumberForProcessing(
      normalizeTypedDecimal(value, formatNumber(amount), allowDecimals)
    )
    value = value.startsWith('.') ? `0${value}` : value
    // Pesos take whole units only: typed or pasted decimals are dropped, never rounded up.
    if (!allowDecimals) value = value.split('.')[0]

    if (!value) {
      setAmount('')
      props.onHandleAmountInputChange?.('')
      return
    }

    // only allow numbers, one decimal separator and 2 decimals
    const localAmountRegex = new RegExp(`^(\\d+([.])?\\d{0,2}|[.]\\d{0,2}|[.])$`)
    // only allow numbers, one decimal separator and amount of decimals equal to token.decimals
    const tokenAmountRegex = new RegExp(
      `^(?:\\d+[.]?\\d{0,${props.token.decimals}}|[.]\\d{0,${props.token.decimals}}|[.])$`
    )

    if (
      (amountType === 'token' && value.match(tokenAmountRegex)) ||
      (amountType === 'local' && value.match(localAmountRegex))
    ) {
      setAmount(value)
      props.onHandleAmountInputChange?.(value)
      return
    }
  }

  function handleSelectPercentageAmount(percentage: number) {
    if (percentage <= 0 || percentage > 1) return

    const percentageAmount = props.token.balance.multipliedBy(percentage)
    const newAmount =
      amountType === 'token'
        ? percentageAmount.decimalPlaces(props.token.decimals).toString()
        : roundFiatValue(
            convertTokenToLocalAmount({
              tokenAmount: percentageAmount,
              tokenInfo: props.token,
              usdToLocalRate,
            }),
            localCurrencySymbol
          )

    if (!newAmount) return

    setAmount(newAmount)
  }

  return {
    amount,
    amountType,
    processedAmounts,
    replaceAmount: setAmount,
    handleToggleAmountType,
    handleAmountInputChange,
    handleSelectPercentageAmount,
  }
}

export default function TokenEnterAmount({
  token,
  inputValue,
  tokenAmount,
  localAmount,
  amountType,
  inputRef,
  inputStyle,
  autoFocus,
  editable = true,
  testID,
  onInputChange,
  toggleAmountType,
  onOpenTokenPicker,
  hasError = false,
  availableLabel,
  showSoftInputOnFocus,
  showExchangeAmount = true,
  noPriceText,
  tokenName,
  onPressMax,
  compact = false,
}: {
  token?: TokenBalance
  inputValue: string
  tokenAmount: string
  localAmount: string
  amountType: AmountEnteredIn
  inputRef: React.MutableRefObject<RNTextInput | null>
  inputStyle?: StyleProp<TextStyle>
  autoFocus?: boolean
  editable?: boolean
  testID?: string
  onInputChange(value: string): void
  toggleAmountType?(): void
  onOpenTokenPicker?(): void
  // Predictive visual signal that the typed amount crossed a validation
  // threshold (over-balance, over-cap, etc.). When true, colors the amount
  // red so the user sees the problem before submit — the inline warning
  // below explains what happened.
  hasError?: boolean
  // Replaces the default "Available: <token amount>" line, for screens that
  // show the balance in their own unit (Pesos, invested amount).
  availableLabel?: string
  // false when the screen draws its own NumberKeypad.
  showSoftInputOnFocus?: boolean
  // Hide the converted amount when the token already is the local currency.
  showExchangeAmount?: boolean
  // Shown under the amount box when the token has no price.
  noPriceText?: string
  // Replaces the generic name ("Dolares") when the screen names the exact token.
  tokenName?: string
  // Small Max beside the balance, for screens that hide the percentage row.
  onPressMax?(): void
  // Small phones: tighter rows so the amount fits above a fixed keypad.
  compact?: boolean
}) {
  const { t } = useTranslation()
  // the startPosition and inputRef variables exist to ensure TextInput
  // displays the start of the value for long values on Android
  // https://github.com/facebook/react-native/issues/14845
  const [startPosition, setStartPosition] = useState<number | undefined>(0)
  // this should never be null, just adding a default to make TS happy
  const localCurrencySymbol = useSelector(getLocalCurrencySymbol) ?? LocalCurrencySymbol.USD

  const placeholder = useMemo(() => {
    const { decimalSeparator } = getNumberFormatSettings()
    return {
      token: new BigNumber(0).toFormat(token?.symbol === 'COPm' ? 0 : 2),
      local: `${localCurrencySymbol}${new BigNumber(0)
        .toFormat(fiatDisplayDecimals(localCurrencySymbol))
        .replaceAll('.', decimalSeparator)}`,
    }
  }, [localCurrencySymbol, token?.symbol])

  const formattedInputValue = useMemo(() => {
    const formattedNumber = formatNumber(inputValue)
    if (amountType === 'token') return formattedNumber
    return formattedNumber !== '' ? `${localCurrencySymbol}${formattedNumber}` : ''
  }, [inputValue, amountType, localCurrencySymbol])

  const handleSetStartPosition = (value?: number) => {
    if (Platform.OS === 'android') {
      setStartPosition(value)
    }
  }

  return (
    <View testID={testID}>
      <Touchable
        borderless
        onPress={onOpenTokenPicker}
        disabled={!onOpenTokenPicker}
        testID={`${testID}/TokenSelect`}
        borderRadius={{
          borderTopLeftRadius: BORDER_RADIUS,
          borderTopRightRadius: BORDER_RADIUS,
          borderBottomLeftRadius: token ? 0 : BORDER_RADIUS,
          borderBottomRightRadius: token ? 0 : BORDER_RADIUS,
        }}
      >
        <View
          style={[
            styles.rowContainer,
            compact && styles.rowCompact,
            {
              borderBottomLeftRadius: token ? 0 : BORDER_RADIUS,
              borderBottomRightRadius: token ? 0 : BORDER_RADIUS,
            },
          ]}
        >
          <View style={styles.tokenInfoContainer}>
            {token ? (
              <>
                <TokenIcon token={token} size={IconSize.MEDIUM} />

                <View style={styles.tokenNameAndAvailable}>
                  <View style={styles.balanceRow}>
                    <Text
                      style={[styles.tokenName, styles.balanceText]}
                      testID={`${testID}/TokenName`}
                    >
                      {tokenName ?? getTokenDisplayName(token.symbol)}
                    </Text>
                    {onPressMax && (
                      <MaxAmountButton onPress={onPressMax} testID={`${testID}/Max`} />
                    )}
                  </View>
                  <View style={styles.balanceRow}>
                    <Text
                      style={[styles.tokenBalance, styles.balanceText]}
                      testID={`${testID}/TokenBalance`}
                    >
                      {availableLabel ?? (
                        <Trans i18nKey="tokenEnterAmount.availableBalance">
                          <TokenDisplay
                            tokenId={token.tokenId}
                            balance
                            amount={token.balance}
                            showLocalAmount={false}
                          />
                        </Trans>
                      )}
                    </Text>
                  </View>
                </View>
              </>
            ) : (
              <Text style={styles.placeholderText}>{t('tokenEnterAmount.selectToken')}</Text>
            )}
          </View>

          {onOpenTokenPicker && <DownArrowIcon height={24} color={Colors.gray3} />}
        </View>
      </Touchable>
      {token && (
        <View
          style={[
            styles.rowContainer,
            compact && styles.rowCompact,
            { borderTopLeftRadius: 0, borderTopRightRadius: 0, borderTopWidth: 0 },
          ]}
        >
          <TextInput
            forwardedRef={inputRef}
            onChangeText={(value) => {
              handleSetStartPosition(undefined)
              onInputChange(value)
            }}
            value={formattedInputValue}
            placeholderTextColor={Colors.gray3}
            placeholder={amountType === 'token' ? placeholder.token : placeholder.local}
            keyboardType="decimal-pad"
            // Work around for RN issue with Samsung keyboards
            // https://github.com/facebook/react-native/issues/22005
            autoCapitalize="words"
            autoFocus={autoFocus}
            // unset lineHeight to allow ellipsis on long inputs on iOS. For
            // android, ellipses doesn't work and unsetting line height causes
            // height changes when amount is entered
            inputStyle={[
              styles.primaryAmountText,
              inputStyle,
              Platform.select({ ios: { lineHeight: undefined } }),
              hasError && styles.amountInputError,
            ]}
            onBlur={() => {
              handleSetStartPosition(0)
            }}
            onFocus={() => {
              const withCurrency = amountType === 'local' ? 1 : 0
              handleSetStartPosition((inputValue?.length ?? 0) + withCurrency)
            }}
            onSelectionChange={() => {
              handleSetStartPosition(undefined)
            }}
            selection={
              Platform.OS === 'android' && typeof startPosition === 'number'
                ? { start: startPosition }
                : undefined
            }
            showClearButton={false}
            showSoftInputOnFocus={showSoftInputOnFocus}
            editable={editable}
            testID={`${testID}/TokenAmountInput`}
          />

          {!showExchangeAmount ? null : token.priceUsd ? (
            <>
              {toggleAmountType && (
                <Touchable
                  onPress={toggleAmountType}
                  style={styles.swapArrowContainer}
                  testID={`${testID}/SwitchTokens`}
                  hitSlop={variables.iconHitslop}
                >
                  <SwapArrows color={Colors.gray3} size={24} />
                </Touchable>
              )}

              <Text
                numberOfLines={1}
                style={[styles.secondaryAmountText, { flex: 0, textAlign: 'right' }]}
                testID={`${testID}/ExchangeAmount`}
              >
                {amountType === 'token'
                  ? `${APPROX_SYMBOL} ${localAmount ? localAmount : placeholder.local}`
                  : `${APPROX_SYMBOL} ${tokenAmount ? tokenAmount : placeholder.token}`}
              </Text>
            </>
          ) : null}
        </View>
      )}
      {token && showExchangeAmount && !token.priceUsd && (
        <Text style={styles.noPriceLine} testID={`${testID}/NoPrice`}>
          {noPriceText ?? t('tokenEnterAmount.fiatPriceUnavailable')}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  rowContainer: {
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: BORDER_RADIUS,
    padding: Spacing.Regular16,
    backgroundColor: Colors.gray1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.Tiny4,
  },
  rowCompact: {
    paddingVertical: Spacing.Smallest8,
  },
  tokenInfoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.Smallest8,
    flexShrink: 1,
  },
  tokenNameAndAvailable: {
    flexShrink: 1,
  },
  tokenName: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Smallest8,
  },
  balanceText: {
    flexShrink: 1,
  },
  tokenBalance: {
    ...typeScale.bodySmall,
    color: Colors.gray3,
  },
  noPriceLine: {
    ...typeScale.bodySmall,
    color: Colors.gray3,
    marginTop: Spacing.Smallest8,
  },
  primaryAmountText: {
    ...typeScale.titleMedium,
    paddingTop: 0,
    paddingBottom: 0,
    color: Colors.black,
  },
  amountInputError: {
    color: Colors.error,
  },
  secondaryAmountText: {
    ...typeScale.bodyMedium,
    color: Colors.gray3,
  },
  placeholderText: {
    ...typeScale.labelMedium,
    paddingHorizontal: 4,
    color: Colors.gray3,
  },
  swapArrowContainer: {
    transform: [{ rotate: '90deg' }],
  },
})
