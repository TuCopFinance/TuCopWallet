import React from 'react'
import { useTranslation } from 'react-i18next'
import OptionRow from 'src/components/OptionRow'
import Partners from 'src/icons/Partners'

interface Props {
  onPress: () => void
  testID?: string
}

export default function AlianzasRow({ onPress, testID = 'AlianzasRow' }: Props) {
  const { t } = useTranslation()
  return (
    <OptionRow
      variant="card"
      icon={<Partners />}
      title={t('alianzas.row.title')}
      subtitle={t('alianzas.row.subtitle')}
      onPress={onPress}
      testID={testID}
    />
  )
}
