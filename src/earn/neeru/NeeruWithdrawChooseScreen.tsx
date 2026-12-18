import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useLayoutEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { categoryIdFromPositionId } from 'src/earn/neeru/constants'
import { PositionRows } from 'src/earn/neeru/NeeruVaultDetailScreen'
import { neeruPositionsByCategorySelector } from 'src/earn/neeru/selectors'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

type Props = NativeStackScreenProps<StackParamList, Screens.NeeruWithdrawChoose>

// Retirar de Flexible with several positions (redesign v5 s6-59): pick the one to withdraw.
export default function NeeruWithdrawChooseScreen({ navigation, route }: Props) {
  const { pool } = route.params
  const { t } = useTranslation()
  const byCategory = useSelector(neeruPositionsByCategorySelector)
  useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: t('earnFlow.withdrawStep.title') })
  }, [navigation, t])
  const categoryId = categoryIdFromPositionId(pool.positionId)
  const positions = useMemo(
    () =>
      categoryId === null
        ? []
        : [...(byCategory[categoryId] ?? [])]
            .filter((p) => !p.optimistic)
            .sort((a, b) => a.startTs - b.startTs),
    [byCategory, categoryId]
  )

  return (
    <ScrollView contentContainerStyle={styles.content} testID="NeeruWithdrawChoose">
      <View>
        <Text style={styles.heading}>{t('earnFlow.withdrawStep.whichQuestion')}</Text>
        <Text style={styles.subheading}>{t('earnFlow.withdrawStep.whichSub')}</Text>
      </View>
      <PositionRows
        positions={positions}
        pool={pool}
        onPress={(position) => navigate(Screens.NeeruManagePosition, { position, pool })}
      />
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: Spacing.Regular16, gap: Spacing.Thick24, backgroundColor: Colors.white },
  heading: { ...typeScale.titleSmall, color: Colors.black },
  subheading: { ...typeScale.bodySmall, color: Colors.gray4, marginTop: Spacing.Tiny4 },
})
