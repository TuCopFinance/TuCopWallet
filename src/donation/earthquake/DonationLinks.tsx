import React from 'react'
import { useTranslation } from 'react-i18next'
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Path, Rect } from 'react-native-svg'
import AppAnalytics from 'src/analytics/AppAnalytics'
import { EarthquakeDonationEvents } from 'src/analytics/Events'
import { EarthquakeDonationConfig } from 'src/donation/earthquake/config'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import Logger from 'src/utils/Logger'

const TAG = 'donation/earthquake/DonationLinks'
const ICON_SIZE = 16

function IconInstagram() {
  return (
    <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" fill="none">
      <Rect x="2" y="2" width="20" height="20" rx="5" stroke={Colors.accent} strokeWidth={2} />
      <Circle cx="12" cy="12" r="4" stroke={Colors.accent} strokeWidth={2} />
      <Circle cx="17.5" cy="6.5" r="1.2" fill={Colors.accent} />
    </Svg>
  )
}

function IconX() {
  return (
    <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24">
      <Path
        d="M18.244 2h3.308l-7.227 8.257L22.828 21.5h-6.657l-5.215-6.817L4.988 21.5H1.678l7.729-8.831L1.254 2h6.825l4.714 6.231L18.244 2Zm-1.161 17.52h1.833L7.076 3.865H5.109l11.974 15.655Z"
        fill={Colors.accent}
      />
    </Svg>
  )
}

function IconExternal() {
  return (
    <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox="0 0 24 24" fill="none">
      <Path
        d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"
        stroke={Colors.accent}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}

export function openDonationLink(url: string) {
  if (!url) return
  AppAnalytics.track(EarthquakeDonationEvents.earthquake_donation_share_press)
  Linking.openURL(url).catch((error) => Logger.warn(TAG, 'Could not open the link', error))
}

interface Props {
  config: EarthquakeDonationConfig
  withFund?: boolean
  testID: string
}

// Instagram, X and (on the intro) the fund's public page, as 44 pt links.
export default function DonationLinks({ config, withFund = false, testID }: Props) {
  const { t } = useTranslation()
  const links = [
    {
      url: config.refiInstagramUrl,
      label: t('earthquakeDonation.linkInstagram'),
      icon: <IconInstagram />,
      id: 'Instagram',
    },
    { url: config.refiTwitterUrl, label: t('earthquakeDonation.linkX'), icon: <IconX />, id: 'X' },
    ...(withFund
      ? [
          {
            url: config.safeExplorerUrl,
            label: t('earthquakeDonation.linkSafe'),
            icon: <IconExternal />,
            id: 'Fund',
          },
        ]
      : []),
  ].filter((link) => !!link.url)
  if (links.length === 0) return null
  return (
    <View style={styles.row} testID={testID}>
      {links.map((link) => (
        <Pressable
          key={link.id}
          onPress={() => openDonationLink(link.url)}
          style={styles.link}
          accessibilityRole="link"
          accessibilityLabel={link.label}
          testID={`${testID}/${link.id}`}
        >
          {link.icon}
          <Text style={styles.text}>{link.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: Spacing.Regular16,
  },
  link: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.Tiny4,
    paddingHorizontal: Spacing.Smallest8,
  },
  text: {
    ...typeScale.labelSemiBoldMedium,
    color: Colors.accent,
  },
})
