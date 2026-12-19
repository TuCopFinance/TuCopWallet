import * as Keychain from 'react-native-keychain'
import Logger from 'src/utils/Logger'
import { ensureError } from 'src/utils/ensureError'

const TAG = 'storage/keychain'
// the user cancelled error strings are OS specific
const KEYCHAIN_USER_CANCELLED_ERRORS = [
  'user canceled the operation',
  'error: code: 13, msg: cancel',
  'error: code: 10, msg: fingerprint operation canceled by the user',
]

interface SecureStorage {
  key: string
  value: string
  options?: Keychain.Options
}

// Android BiometricPrompt error codes. The message after the code is the
// localized button label or OS text, so only the number is reliable.
const ANDROID_BIOMETRY_CODES: Record<number, string> = {
  1: 'hw_unavailable',
  3: 'timeout',
  5: 'user_cancelled',
  7: 'lockout',
  9: 'lockout_permanent',
  10: 'user_cancelled',
  11: 'not_enrolled',
  12: 'no_hardware',
  13: 'user_cancelled',
  14: 'no_device_credential',
}

// Stable, low-cardinality code for a failed biometric PIN read, for analytics.
export function biometryErrorCode(error: Error): string {
  const text = error.toString().toLowerCase()
  const androidCode = /code:\s*(\d+)/.exec(text)
  if (androidCode) {
    return ANDROID_BIOMETRY_CODES[Number(androidCode[1])] ?? `android_${androidCode[1]}`
  }
  if (KEYCHAIN_USER_CANCELLED_ERRORS.some((cancelled) => text.includes(cancelled))) {
    return 'user_cancelled'
  }
  if (text.includes('lockout')) return 'lockout'
  if (text.includes('keypermanentlyinvalidated') || text.includes('key permanently invalidated')) {
    return 'key_invalidated'
  }
  if (text.includes('errsecauthfailed') || text.includes('-25293')) return 'auth_failed'
  if (text.includes('-25300') || text.includes('null value')) return 'item_missing'
  return 'unknown'
}

export function isUserCancelledError(error: Error) {
  return biometryErrorCode(error) === 'user_cancelled'
}

// iOS LocalAuthentication and Android BiometricPrompt messages when the phone
// has biometry hardware but nothing registered.
const KEYCHAIN_NOT_ENROLLED_ERRORS = [
  'not enrolled',
  'no identities are enrolled',
  'no fingerprints enrolled',
  'none_enrolled',
  'biometry is not enrolled',
]

export function isBiometryNotEnrolledError(error: Error) {
  const text = error.toString().toLowerCase()
  return KEYCHAIN_NOT_ENROLLED_ERRORS.some((notEnrolled) => text.includes(notEnrolled))
}

export async function storeItem({ key, value, options = {} }: SecureStorage) {
  try {
    const result = await Keychain.setGenericPassword('CELO', value, {
      service: key,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      rules: Keychain.SECURITY_RULES.NONE,
      ...options,
    })
    if (result === false) {
      throw new Error('Store result false')
    }

    // check that we can correctly read the keychain before proceeding
    const retrievedResult = await retrieveStoredItem(key)
    if (retrievedResult !== value) {
      await removeStoredItem(key)
      Logger.error(
        `${TAG}@storeItem`,
        `Retrieved value for key '${key}' does not match stored value`
      )
      throw new Error(`Retrieved value for key '${key}' does not match stored value`)
    }

    return result
  } catch (error) {
    Logger.error(TAG, 'Error storing item', error, true, value)
    throw error
  }
}

export async function retrieveStoredItem(key: string, options: Keychain.Options = {}) {
  try {
    const item = await Keychain.getGenericPassword({
      service: key,
      ...options,
    })
    if (!item) {
      return null
    }
    return item.password
  } catch (err) {
    const error = ensureError(err)
    if (!isUserCancelledError(error)) {
      // triggered when biometry verification fails and user cancels the action
      Logger.error(TAG, 'Error retrieving stored item', error, true)
    }
    throw error
  }
}

export async function removeStoredItem(key: string) {
  try {
    return Keychain.resetGenericPassword({
      service: key,
    })
  } catch (error) {
    Logger.error(TAG, 'Error clearing item', error, true)
    throw error
  }
}

export async function listStoredItems() {
  try {
    return Keychain.getAllGenericPasswordServices()
  } catch (error) {
    Logger.error(TAG, 'Error listing items', error, true)
    throw error
  }
}
