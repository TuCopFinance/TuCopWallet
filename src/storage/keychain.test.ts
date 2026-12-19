import { biometryErrorCode, isUserCancelledError } from 'src/storage/keychain'

describe('biometryErrorCode', () => {
  it.each([
    ['code: 13, msg: Cancel', 'user_cancelled'],
    ['code: 13, msg: Usar mi PIN', 'user_cancelled'],
    ['code: 10, msg: Fingerprint operation canceled by the user', 'user_cancelled'],
    ['code: 5, msg: Operacion cancelada', 'user_cancelled'],
    ['User canceled the operation.', 'user_cancelled'],
    ['code: 7, msg: Too many attempts', 'lockout'],
    ['code: 9, msg: Too many attempts. Fingerprint sensor disabled.', 'lockout_permanent'],
    ['code: 11, msg: No fingerprints enrolled', 'not_enrolled'],
    ['code: 42, msg: something new', 'android_42'],
    ['android.security.keystore.KeyPermanentlyInvalidatedException', 'key_invalidated'],
    ['The user name or passphrase you entered is not correct. (-25293)', 'auth_failed'],
    ['Failed to retrieve pin with biometry, recieved null value', 'item_missing'],
    ['Something else', 'unknown'],
  ])('%s -> %s', (message, code) => {
    expect(biometryErrorCode(new Error(message))).toBe(code)
  })
})

describe('isUserCancelledError', () => {
  it('only matches a dismissed prompt', () => {
    expect(isUserCancelledError(new Error('code: 13, msg: Usar mi PIN'))).toBe(true)
    expect(isUserCancelledError(new Error('code: 7, msg: Too many attempts'))).toBe(false)
  })
})
