import * as React from 'react'
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import ListItem from 'src/components/ListItem'
import Switch from 'src/components/Switch'
import TextInput from 'src/components/TextInput'
import ForwardChevron from 'src/icons/navigation/ForwardChevron'
import OpenLinkIcon from 'src/icons/actions/OpenLinkIcon'
import colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'

interface WrapperProps {
  testID?: string
  onPress?: () => void
  children: React.ReactNode
  borderless?: boolean
}

function Wrapper({ testID, onPress, borderless, children }: WrapperProps) {
  return (
    <ListItem testID={testID} onPress={onPress} borderless={borderless}>
      {children}
    </ListItem>
  )
}

function Title({ value, danger }: { value: string; danger?: boolean }) {
  return (
    <View style={[styles.left]}>
      {<Text style={danger ? [styles.title, styles.danger] : styles.title}>{value}</Text>}
    </View>
  )
}

function TitleWithDetails({ value, details }: { value: string; details: string }) {
  return (
    <View style={styles.left}>
      <Text style={styles.title}>{value}</Text>
      <Text style={styles.inlineDetails}>{details}</Text>
    </View>
  )
}

type BaseProps = {
  title: string
  icon?: React.ReactNode
} & Omit<WrapperProps, 'children'>

type SettingsItemTextValueProps = {
  value?: string | null
  details?: string | null
  badge?: React.ReactNode
  showChevron?: boolean
  isValueActionable?: boolean
  isExternalLink?: boolean
} & BaseProps

export function SettingsItemTextValue({
  testID,
  title,
  value,
  showChevron,
  onPress,
  isValueActionable,
  icon,
  borderless,
  isExternalLink,
  details,
  badge,
}: SettingsItemTextValueProps) {
  const { fontScale } = useWindowDimensions()
  // With large text the title column gets too narrow next to a pill or value and
  // words split ("recuperaci / on"), so the pill or value moves under the title.
  const stacked = fontScale > 1 && (!!badge || !!value)
  const badgeAndValue = (
    <>
      {!!badge && <View style={styles.badge}>{badge}</View>}
      {!!value && (
        <Text
          testID={testID ? `${testID}/value` : `${title}/value`}
          style={isValueActionable ? styles.valueActionable : styles.value}
        >
          {value}
        </Text>
      )}
    </>
  )
  return (
    <Wrapper borderless={borderless} testID={testID} onPress={onPress}>
      <View style={styles.container}>
        {!!icon && <View style={styles.iconContainer}>{icon}</View>}
        {stacked ? (
          <View style={styles.left} testID={testID ? `${testID}/stacked` : undefined}>
            <Text style={styles.title}>{title}</Text>
            {!!details && <Text style={styles.inlineDetails}>{details}</Text>}
            <View style={styles.stackedBadge}>{badgeAndValue}</View>
          </View>
        ) : details ? (
          <TitleWithDetails value={title} details={details} />
        ) : (
          <Title value={title} />
        )}
        <View style={styles.right}>
          {!stacked && badgeAndValue}
          {(!!value || showChevron || !!badge) && (
            <ForwardChevron height={12} color={isValueActionable ? colors.accent : colors.gray3} />
          )}
          {isExternalLink && <OpenLinkIcon size={16} color={colors.black} />}
        </View>
      </View>
    </Wrapper>
  )
}

type SettingsItemSwitchProps = {
  value: boolean
  onValueChange: (value: boolean) => void
  details?: string | null
} & Omit<BaseProps, 'onPress'>

export function SettingsItemSwitch({
  testID,
  title,
  onValueChange,
  value,
  details,
  icon,
}: SettingsItemSwitchProps) {
  return (
    <Wrapper>
      <View style={styles.container}>
        {!!icon && <View style={styles.iconContainer}>{icon}</View>}
        <Title value={title} />
        <Switch
          testID={testID}
          value={value}
          onValueChange={onValueChange}
          accessibilityLabel={title}
        />
      </View>
      {!!details && (
        <View>
          <Text style={styles.details}>{details}</Text>
        </View>
      )}
    </Wrapper>
  )
}

type SettingsExpandedItemProps = {
  details?: string | null
  danger?: boolean
} & BaseProps

export function SettingsExpandedItem({
  testID,
  title,
  details,
  onPress,
  borderless,
  icon,
  danger,
}: SettingsExpandedItemProps) {
  return (
    <Wrapper testID={testID} onPress={onPress} borderless={borderless}>
      <View style={styles.container}>
        {!!icon && <View style={styles.iconContainer}>{icon}</View>}
        <Title value={title} danger={danger} />
      </View>
      {!!details && (
        <View>
          <Text style={styles.details}>{details}</Text>
        </View>
      )}
    </Wrapper>
  )
}

type SettingsItemInputProps = {
  value: string
  placeholder?: string
  onValueChange: (value: string) => void
} & Omit<BaseProps, 'onPress'>

export function SettingsItemInput({
  testID,
  title,
  onValueChange,
  value,
  placeholder,
}: SettingsItemInputProps) {
  const onFocus = () => {
    setInputColor(colors.black)
  }
  const onBlur = () => {
    setInputColor(colors.gray4)
  }

  const [inputColor, setInputColor] = React.useState(colors.gray4)
  return (
    <Wrapper>
      <View style={styles.container}>
        <Title value={title} />
        <TextInput
          testID={testID}
          style={styles.input}
          inputStyle={[styles.innerInput, { color: inputColor }]}
          onFocus={onFocus}
          onBlur={onBlur}
          value={value}
          placeholder={placeholder}
          onChangeText={onValueChange}
          showClearButton={false}
          multiline={true}
        />
      </View>
    </Wrapper>
  )
}

type SettingsItemCtaProps = {
  cta: JSX.Element
  showChevron?: boolean
} & BaseProps

export function SettingsItemCta({
  testID,
  showChevron,
  title,
  cta,
  onPress,
}: SettingsItemCtaProps) {
  return (
    <Wrapper testID={testID} onPress={onPress}>
      <View style={styles.container}>
        <Title value={title} />
        <View style={styles.right}>{cta}</View>
        {showChevron && <ForwardChevron height={12} color={colors.gray3} />}
      </View>
    </Wrapper>
  )
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  left: {
    justifyContent: 'center',
    flex: 1,
  },
  title: {
    ...typeScale.bodyMedium,
    color: colors.black,
  },
  danger: {
    color: colors.errorDark,
  },
  inlineDetails: {
    ...typeScale.bodySmall,
    color: colors.gray4,
    paddingTop: Spacing.Tiny4,
  },
  badge: {
    marginRight: Spacing.Smallest8,
  },
  value: {
    ...typeScale.bodyMedium,
    color: colors.gray4,
    marginRight: 16,
  },
  valueActionable: {
    ...typeScale.bodyMedium,
    color: colors.accent,
    marginRight: 16,
  },
  details: {
    ...typeScale.bodySmall,
    color: colors.gray4,
    paddingTop: 16,
    paddingRight: 16,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stackedBadge: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingTop: Spacing.Tiny4,
  },
  input: {
    justifyContent: 'flex-end',
    paddingLeft: 16,
  },
  innerInput: {
    minWidth: 160,
    textAlign: 'right',
    paddingVertical: 0,
    color: colors.gray4,
  },
  iconContainer: {
    paddingRight: Spacing.Regular16,
  },
})
