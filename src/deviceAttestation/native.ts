import { NativeModules, Platform } from 'react-native'
import { PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER } from 'src/config'
import { DeviceCheckUnsupportedError } from 'src/deviceAttestation/errors'
import { removeStoredItem, retrieveStoredItem, storeItem } from 'src/storage/keychain'

// android/.../DeviceIntegrityModule.kt
interface AndroidDeviceIntegrity {
  getDeviceId(): Promise<string>
  requestToken(requestHash: string, cloudProjectNumber: string): Promise<string>
}

// ios/TuCop/DeviceIntegrity.m
interface IosDeviceIntegrity {
  isSupported(): Promise<boolean>
  generateKey(): Promise<string>
  attestKey(keyId: string, clientDataHash: string): Promise<string>
  generateAssertion(keyId: string, clientDataHash: string): Promise<string>
}

export type Evidence =
  | { platform: 'android'; device_id: string; integrity_token: string }
  | { platform: 'ios'; device_id: string; attestation: string }
  | { platform: 'ios'; device_id: string; assertion: string }

// The hash that ties the evidence to one challenge, wallet and device.
export type BindingHash = (platform: 'android' | 'ios', deviceId: string) => Buffer

export interface DeviceProof {
  evidence: Evidence
  // The backend accepted it / does not know the key it was made with.
  accepted?: () => Promise<void>
  keyUnknown?: () => Promise<void>
}

const APP_ATTEST_KEY = 'APP_ATTEST_KEY_ID'
const NATIVE_TIMEOUT_MS = 20_000

function nativeModule<T>(): T | undefined {
  return NativeModules.DeviceIntegrity as T | undefined
}

export function canProveDevice(): boolean {
  if (!nativeModule()) return false
  return Platform.OS === 'ios' || !!PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('device check timed out')), NATIVE_TIMEOUT_MS)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

async function proveAndroid(bindingHash: BindingHash): Promise<DeviceProof> {
  const native = nativeModule<AndroidDeviceIntegrity>()!
  const deviceId = await native.getDeviceId()
  const token = await inTime(
    native.requestToken(
      bindingHash('android', deviceId).toString('hex'),
      PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER
    )
  )
  return {
    evidence: { platform: 'android', device_id: deviceId, integrity_token: token },
  }
}

// Kept so a retry after Apple was unreachable reuses the key, as Apple asks,
// instead of making a new one each time.
let unattestedKeyId: string | null = null

async function proveIos(bindingHash: BindingHash): Promise<DeviceProof> {
  const native = nativeModule<IosDeviceIntegrity>()!
  if (!(await native.isSupported())) throw new DeviceCheckUnsupportedError()

  const storedKeyId = await retrieveStoredItem(APP_ATTEST_KEY)
  if (storedKeyId) {
    const hash = bindingHash('ios', storedKeyId).toString('base64')
    try {
      const assertion = await inTime(native.generateAssertion(storedKeyId, hash))
      return {
        evidence: { platform: 'ios', device_id: storedKeyId, assertion },
        keyUnknown: async () => {
          await removeStoredItem(APP_ATTEST_KEY)
        },
      }
    } catch (err) {
      // A restored backup brings the id without the key behind it.
      if ((err as { code?: string }).code !== 'invalid_key') throw err
      await removeStoredItem(APP_ATTEST_KEY)
    }
  }

  const keyId = unattestedKeyId ?? (await native.generateKey())
  unattestedKeyId = keyId
  let attestation: string
  try {
    attestation = await inTime(
      native.attestKey(keyId, bindingHash('ios', keyId).toString('base64'))
    )
  } catch (err) {
    if ((err as { code?: string }).code !== 'server_unavailable') unattestedKeyId = null
    throw err
  }
  // Attested once, whatever the backend says: Apple does not attest it again.
  unattestedKeyId = null
  return {
    evidence: { platform: 'ios', device_id: keyId, attestation },
    accepted: async () => {
      await storeItem({ key: APP_ATTEST_KEY, value: keyId })
    },
  }
}

export function proveDevice(bindingHash: BindingHash): Promise<DeviceProof> {
  return Platform.OS === 'ios' ? proveIos(bindingHash) : proveAndroid(bindingHash)
}
