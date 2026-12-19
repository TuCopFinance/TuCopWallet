import { i18n as i18nType } from 'i18next'
import { formatHourMinute, formatWeekday } from 'src/utils/time'

// "domingo" / "7:00 p. m." for "en pausa hasta el {{day}} a las {{time}}",
// in the phone's time zone.
export function pauseEndsParams(endsAt: Date, i18next: i18nType) {
  const timestamp = endsAt.getTime()
  return { day: formatWeekday(timestamp, i18next), time: formatHourMinute(timestamp, i18next) }
}
