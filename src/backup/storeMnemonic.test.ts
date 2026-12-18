import { getStoredMnemonic, storeMnemonic } from 'src/backup/utils'
import { retrieveStoredItem, storeItem } from 'src/storage/keychain'
import Logger from 'src/utils/Logger'

jest.mock('src/storage/keychain')
jest.mock('src/utils/aes', () => ({
  aesEncrypt: jest.fn((phrase: string) => `encrypted-${phrase}`),
  aesDecrypt: jest.fn((blob: string) => blob.replace('encrypted-', '')),
}))

const mnemonic = 'prosper winner find donate tape cry jelly sea scorpion hockey rocket bridge'
const password = 'secret-password'
const account = '0x0000000000000000000000000000000000007E57'

function loggedArgs() {
  return [Logger.debug, Logger.info, Logger.warn, Logger.error].flatMap((fn) =>
    jest.mocked(fn).mock.calls.flat()
  )
}

describe('mnemonic storage logging', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Logger, 'debug').mockImplementation(() => undefined)
    jest.spyOn(Logger, 'info').mockImplementation(() => undefined)
    jest.spyOn(Logger, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined)
  })

  it('never logs the mnemonic or its encrypted form when storing it', async () => {
    await storeMnemonic(mnemonic, account, password)

    expect(storeItem).toHaveBeenCalledWith({ key: 'mnemonic', value: `encrypted-${mnemonic}` })
    const logged = JSON.stringify(loggedArgs())
    expect(logged).not.toContain(mnemonic)
    expect(logged).not.toContain('encrypted-')
  })

  it('never logs the mnemonic, the password or the encrypted form when reading it', async () => {
    jest.mocked(retrieveStoredItem).mockResolvedValueOnce(`encrypted-${mnemonic}`)

    await expect(getStoredMnemonic(account, password)).resolves.toBe(mnemonic)

    const logged = JSON.stringify(loggedArgs())
    expect(logged).not.toContain(mnemonic)
    expect(logged).not.toContain('encrypted-')
    expect(logged).not.toContain(password)
  })
})
