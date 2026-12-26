import React from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Text, View } from 'react-native'
import { copLabel, usdLabel } from 'src/bridgeramp/display'
import Colors from 'src/styles/colors'
import { typeScale } from 'src/styles/fonts'
import { Spacing } from 'src/styles/styles'
import { ClientLimitService } from 'src/tucopramp/clientLimitErrors'
import {
  ClientLimitsHalf,
  ClientServiceLimits,
  levelLabel,
  limitAmountLabel,
  nextLevelHint,
  resetsAtLabel,
} from 'src/tucopramp/clientLimits'

interface Props {
  // From useClientLimits; null hides the card (flag off, half missing, error).
  limits: ClientLimitsHalf | null
  // The services this flow uses, in display order. Services the half does
  // not list are skipped.
  services: ClientLimitService[]
  // Tu nivel: the card is titled "<service> · <level>" and each service is one short line.
  serviceName?: string
  testID?: string
}

function moneyLabel(limit: ClientServiceLimits, amount: string) {
  return limit.currency === 'USDC' ? usdLabel(amount) : copLabel(amount)
}

// "Compras: hasta COP$2.000.000 · hoy COP$1.500.000"
function shortLine(t: TFunction, limit: ClientServiceLimits): string | null {
  if (!limit.available) return t('clientLimits.short.notAvailable')
  const pausedUntil = resetsAtLabel(limit.paused_until)
  if (pausedUntil) return t('clientLimits.short.paused', { time: pausedUntil })
  const max = limit.max_per_operation ? moneyLabel(limit, limit.max_per_operation) : null
  const day = limit.day ? moneyLabel(limit, limit.day.remaining) : null
  const month = limit.month ? moneyLabel(limit, limit.month.remaining) : null
  if (max && day) return t('clientLimits.short.maxAndDay', { max, day })
  if (max && month) return t('clientLimits.short.maxAndMonth', { max, month })
  if (max) return t('clientLimits.short.max', { max })
  if (day) return t('clientLimits.short.day', { day })
  if (month) return t('clientLimits.short.month', { month })
  return null
}

// "Tu nivel": the person's own level, what they can move per operation and
// what is left today / this month, plus how to reach the next level.
export default function ClientLevelCard({
  limits,
  services,
  serviceName,
  testID = 'client-level-card',
}: Props) {
  const { t } = useTranslation()
  if (!limits) return null
  const shown = services.filter((service) => !!limits.services[service])
  if (shown.length === 0 && !limits.blocked) return null
  const hint = limits.blocked ? null : nextLevelHint(t, limits.next_level)
  const level = levelLabel(t, limits.level_name, limits.level)

  if (serviceName) {
    return (
      <View style={styles.card} testID={testID}>
        <Text style={styles.title} testID={`${testID}-level`}>
          {t('clientLimits.titleService', { service: serviceName, level })}
        </Text>
        {!limits.blocked && !!limits.inactive && (
          <Text style={styles.line} testID={`${testID}-inactive`}>
            {t('clientLimits.inactiveShort')}
          </Text>
        )}
        {!limits.blocked && limits.wallet_proven === false && limits.level > 1 && (
          <Text style={styles.line} testID={`${testID}-unproven`}>
            {t('clientLimits.walletUnproven')}
          </Text>
        )}
        {limits.blocked ? (
          <Text style={styles.line} testID={`${testID}-blocked`}>
            {t('clientLimits.blocked')}
          </Text>
        ) : (
          shown.map((service) => {
            const line = shortLine(t, limits.services[service]!)
            return line ? (
              <Text key={service} style={styles.line} testID={`${testID}-${service}`}>
                {`${t(`clientLimits.services.${service}`)}: ${line}`}
              </Text>
            ) : null
          })
        )}
        {!!hint && (
          <Text style={styles.hint} testID={`${testID}-next`}>
            {hint}
          </Text>
        )}
      </View>
    )
  }

  return (
    <View style={styles.card} testID={testID}>
      <Text style={styles.title} testID={`${testID}-level`}>
        {t('clientLimits.title', { level })}
      </Text>
      {!limits.blocked && !!limits.inactive && (
        <Text style={styles.line} testID={`${testID}-inactive`}>
          {t('clientLimits.inactive')}
        </Text>
      )}
      {/* level is the client's (document's) level; an unproven wallet only
          runs below it when that level is above Nuevo. */}
      {!limits.blocked && limits.wallet_proven === false && limits.level > 1 && (
        <Text style={styles.line} testID={`${testID}-unproven`}>
          {t('clientLimits.walletUnproven')}
        </Text>
      )}
      {limits.blocked ? (
        <Text style={styles.line} testID={`${testID}-blocked`}>
          {t('clientLimits.blocked')}
        </Text>
      ) : (
        shown.map((service) => {
          const limit = limits.services[service]!
          const pausedUntil = resetsAtLabel(limit.paused_until)
          return (
            <View key={service} style={styles.service} testID={`${testID}-${service}`}>
              {shown.length > 1 && (
                <Text style={styles.serviceName}>{t(`clientLimits.services.${service}`)}</Text>
              )}
              {!limit.available ? (
                <Text style={styles.line}>{t('clientLimits.notAvailable')}</Text>
              ) : (
                <>
                  {!!pausedUntil && (
                    <Text style={styles.line} testID={`${testID}-${service}-paused`}>
                      {t('clientLimits.pausedUntil', { time: pausedUntil })}
                    </Text>
                  )}
                  {!!limit.min_per_operation && !!limit.max_per_operation && (
                    <Text style={styles.line}>
                      {t('clientLimits.perOperation', {
                        min: limitAmountLabel(t, limit.min_per_operation, limit.currency),
                        max: limitAmountLabel(t, limit.max_per_operation, limit.currency),
                      })}
                    </Text>
                  )}
                  {(!!limit.day || !!limit.month) && (
                    <Text style={styles.line}>
                      {limit.day && limit.month
                        ? t('clientLimits.remaining', {
                            day: limitAmountLabel(t, limit.day.remaining, limit.currency),
                            month: limitAmountLabel(t, limit.month.remaining, limit.currency),
                          })
                        : limit.day
                          ? t('clientLimits.remainingDay', {
                              day: limitAmountLabel(t, limit.day.remaining, limit.currency),
                            })
                          : t('clientLimits.remainingMonth', {
                              month: limitAmountLabel(t, limit.month!.remaining, limit.currency),
                            })}
                    </Text>
                  )}
                </>
              )}
            </View>
          )
        })
      )}
      {!!hint && (
        <Text style={styles.hint} testID={`${testID}-next`}>
          {hint}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.gray1,
    borderRadius: Spacing.Small12,
    padding: Spacing.Small12,
    marginBottom: Spacing.Regular16,
  },
  title: {
    ...typeScale.labelSemiBoldSmall,
    color: Colors.black,
  },
  service: {
    marginTop: Spacing.Tiny4,
  },
  serviceName: {
    ...typeScale.labelSmall,
    color: Colors.black,
  },
  line: {
    ...typeScale.bodySmall,
    color: Colors.gray4,
  },
  hint: {
    ...typeScale.bodySmall,
    color: Colors.primary,
    marginTop: Spacing.Tiny4,
  },
})
