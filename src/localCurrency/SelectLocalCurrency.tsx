import React from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, ListRenderItemInfo, ScrollView, StyleSheet, Text } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import SelectionOption from 'src/components/SelectionOption'
import { selectPreferredCurrency } from 'src/localCurrency/actions'
import {
  LOCAL_CURRENCY_CODES,
  LocalCurrencyCode,
  LocalCurrencySymbol,
} from 'src/localCurrency/consts'
import { useLocalCurrencyCode } from 'src/localCurrency/hooks'
import { headerWithBackButton } from 'src/navigator/Headers'
import { navigate, navigateBack } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import Colors from 'src/styles/colors'
import { useDispatch } from 'src/redux/hooks'
import { typeScale } from 'src/styles/fonts'

const DEFAULT_CURRENCY_CODE = LocalCurrencyCode.COP

function keyExtractor(item: LocalCurrencyCode) {
  return item
}

function SelectLocalCurrency() {
  const selectedCurrencyCode = useLocalCurrencyCode() || DEFAULT_CURRENCY_CODE
  const dispatch = useDispatch()
  const { t } = useTranslation()

  const onSelect = (_text: string, code: LocalCurrencyCode) => {
    const changed = code !== selectedCurrencyCode
    dispatch(selectPreferredCurrency(code))

    // Wait for next frame before navigating back
    // so the user can see the changed selection briefly
    requestAnimationFrame(() => {
      if (changed) {
        navigate(Screens.PreferencesSubmenu, { notice: 'currencyChanged' })
      } else {
        navigateBack()
      }
    })
  }

  const renderItem = ({ item: code }: ListRenderItemInfo<LocalCurrencyCode>) => {
    return (
      <SelectionOption
        key={code}
        text={`${t(`preferencesScreen.currencyName.${code}`)} (${LocalCurrencySymbol[code]})`}
        onSelect={onSelect}
        isSelected={code === selectedCurrencyCode}
        data={code}
        testID={`SelectLocalCurrency/${code}`}
      />
    )
  }

  return (
    <ScrollView style={styles.container} testID="SelectLocalCurrencyScrollView">
      <SafeAreaView edges={['bottom']}>
        <Text style={styles.title} testID={'ChooseCurrencyTitle'}>
          {t('preferencesScreen.currencyQuestion')}
        </Text>
        <Text style={styles.subtitle}>{t('preferencesScreen.currencySubtitle')}</Text>
        <FlatList
          initialNumToRender={LOCAL_CURRENCY_CODES.length}
          style={styles.container}
          data={LOCAL_CURRENCY_CODES}
          extraData={selectedCurrencyCode}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
        />
      </SafeAreaView>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  title: {
    ...typeScale.titleSmall,
    color: Colors.black,
    marginHorizontal: 16,
    marginTop: 16,
  },
  subtitle: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    margin: 16,
    marginTop: 8,
  },
})

SelectLocalCurrency.navigationOptions = () => ({
  ...headerWithBackButton,
  headerTitle: '',
})

export default SelectLocalCurrency
