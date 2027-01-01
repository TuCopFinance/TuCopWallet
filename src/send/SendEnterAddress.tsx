import { NativeStackScreenProps } from '@react-navigation/native-stack'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Button, { BtnSizes } from 'src/components/Button'
import FullAddress from 'src/components/FullAddress'
import KeyboardAwareScrollView from 'src/components/KeyboardAwareScrollView'
import KeyboardSpacer from 'src/components/KeyboardSpacer'
import QrScanButton from 'src/components/QrScanButton'
import StepProgress from 'src/components/StepProgress'
import Touchable from 'src/components/Touchable'
import { PasteAwareWrappedElementProps, withPasteAware } from 'src/components/WithPasteAware'
import CustomHeader from 'src/components/header/CustomHeader'
import { customTabHeader, noHeader } from 'src/navigator/Headers'
import { navigate } from 'src/navigator/NavigationService'
import { Screens } from 'src/navigator/Screens'
import { StackParamList } from 'src/navigator/types'
import { useSelector } from 'src/redux/hooks'
import {
  ADDRESS_LENGTH,
  findLookalikeRecipient,
  validateSendAddress,
} from 'src/send/addressValidation'
import { useSendRecipients } from 'src/send/hooks'
import { savedRecipientsSelector } from 'src/send/selectors'
import { navigateToSendAmountStep } from 'src/send/sendFlowNavigation'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import variables from 'src/styles/variables'
import { walletAddressSelector } from 'src/web3/selectors'

type Props = NativeStackScreenProps<StackParamList, Screens.SendEnterAddress>

function PasteCopiedRowView({
  isPasteIconVisible,
  onPressPaste,
  clipboardContent,
}: PasteAwareWrappedElementProps) {
  const { t } = useTranslation()
  if (!(isPasteIconVisible && clipboardContent)) {
    return null
  }
  return (
    <Touchable onPress={onPressPaste} testID="SendEnterAddress/PasteCopied" borderRadius={12}>
      <View style={styles.pasteRow}>
        <Text style={styles.pasteTitle}>{t('sendFlow.address.pasteCopied')}</Text>
        <FullAddress address={clipboardContent} />
      </View>
    </Touchable>
  )
}

const PasteCopiedRow = withPasteAware(PasteCopiedRowView)

// "Enviar 1 de 4: cual es la direccion" (redesign v5 s2-24, s2-03, s2-04).
export default function SendEnterAddress({ route }: Props) {
  const { t } = useTranslation()
  const forceTokenId = route.params?.forceTokenId
  const defaultTokenIdOverride = route.params?.defaultTokenIdOverride
  const [value, setValue] = useState(route.params?.prefillAddress ?? '')
  const [touched, setTouched] = useState(!!route.params?.prefillAddress)

  const ownAddress = useSelector(walletAddressSelector)
  const saved = useSelector(savedRecipientsSelector)
  const { recentRecipients } = useSendRecipients()

  const validation = validateSendAddress(value, ownAddress)
  const showError =
    !validation.valid &&
    validation.error !== 'empty' &&
    (touched || value.trim().length >= ADDRESS_LENGTH)

  const errorText = (() => {
    if (validation.valid || !showError) {
      return null
    }
    switch (validation.error) {
      case 'missingChars':
        return t('sendFlow.address.errors.missingChars', { count: validation.count })
      case 'tooLong':
        return t('sendFlow.address.errors.tooLong', { count: validation.count })
      case 'ownAddress':
        return t('sendFlow.address.errors.ownAddress')
      default:
        return t('sendFlow.address.errors.invalid')
    }
  })()

  const onPaste = (text: string) => {
    setValue(text)
    setTouched(true)
  }

  const onContinue = () => {
    if (!validation.valid) {
      return
    }
    const address = validation.address
    const savedMatch = saved.find((item) => item.address === address)
    const isRecent = recentRecipients.some((recent) => recent.address?.toLowerCase() === address)
    if (savedMatch || isRecent) {
      navigateToSendAmountStep({
        address,
        name: savedMatch?.name,
        isFromScan: false,
        forceTokenId,
        defaultTokenIdOverride,
      })
      return
    }
    const lookalike = findLookalikeRecipient(address, saved, recentRecipients) ?? undefined
    navigate(Screens.SendConfirmAddress, {
      address,
      lookalike,
      isFromScan: false,
      forceTokenId,
      defaultTokenIdOverride,
    })
  }

  return (
    <SafeAreaView style={styles.body} edges={['top', 'bottom']}>
      <CustomHeader
        style={{ paddingHorizontal: variables.contentPadding }}
        left={customTabHeader.headerLeft()}
        title={t('sendSelectRecipient.header')}
      />
      <View style={styles.stepProgress}>
        <StepProgress step={1} totalSteps={4} />
      </View>
      <KeyboardAwareScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{t('sendFlow.address.title')}</Text>
        <Text style={styles.body2}>{t('sendFlow.address.body')}</Text>
        <Text style={styles.label}>{t('walletAddress')}</Text>
        <View style={[styles.field, showError && styles.fieldError]}>
          <TextInput
            value={value}
            onChangeText={setValue}
            onBlur={() => setTouched(true)}
            placeholder={t('sendFlow.address.placeholder') ?? undefined}
            placeholderTextColor={Colors.gray4}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
            accessibilityLabel={t('walletAddress') ?? undefined}
            testID="SendEnterAddress/Input"
          />
          {value ? (
            <Touchable
              onPress={() => {
                setValue('')
                setTouched(false)
              }}
              style={styles.clear}
              accessibilityLabel={t('sendFlow.address.clearA11y') ?? undefined}
              testID="SendEnterAddress/Clear"
            >
              <Text style={styles.clearText}>{t('sendFlow.address.clear')}</Text>
            </Touchable>
          ) : (
            <QrScanButton testID="SendEnterAddress/Scan" />
          )}
        </View>
        {!!errorText && (
          <Text style={styles.error} testID="SendEnterAddress/Error">
            {errorText}
          </Text>
        )}
        {!validation.valid && (
          <PasteCopiedRow
            value={value}
            onChangeText={onPaste}
            shouldShowClipboard={(content: string) =>
              content !== value && validateSendAddress(content, null).valid
            }
          />
        )}
      </KeyboardAwareScrollView>
      <View style={styles.footer}>
        <Button
          text={t('continue')}
          onPress={onContinue}
          disabled={!validation.valid}
          size={BtnSizes.FULL}
          testID="SendEnterAddress/Continue"
        />
      </View>
      <KeyboardSpacer />
    </SafeAreaView>
  )
}

SendEnterAddress.navigationOptions = noHeader

const styles = StyleSheet.create({
  stepProgress: {
    paddingHorizontal: Spacing.Regular16,
  },
  body: {
    flex: 1,
  },
  content: {
    padding: Spacing.Regular16,
    gap: Spacing.Smallest8,
  },
  title: {
    ...typeScale.titleMedium,
    color: Colors.black,
  },
  body2: {
    ...typeScale.bodyMedium,
    color: Colors.gray4,
    marginBottom: Spacing.Regular16,
  },
  label: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.gray4,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.gray2,
    borderRadius: 8,
    paddingLeft: Spacing.Regular16,
    minHeight: 52,
  },
  fieldError: {
    borderColor: Colors.error,
  },
  input: {
    ...typeScale.bodySmall,
    color: Colors.black,
    flex: 1,
    minWidth: 0,
  },
  clear: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.Small12,
  },
  clearText: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.primary,
  },
  error: {
    ...typeScale.bodySmall,
    color: Colors.errorDark,
  },
  pasteRow: {
    backgroundColor: Colors.gray1,
    borderRadius: 12,
    padding: Spacing.Regular16,
    marginTop: Spacing.Regular16,
    gap: 4,
  },
  pasteTitle: {
    ...typeScale.labelMedium,
    color: Colors.black,
  },
  footer: {
    padding: Spacing.Regular16,
  },
})
