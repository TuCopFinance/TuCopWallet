export enum Actions {
  IMPORT_BACKUP_PHRASE = 'IMPORT/IMPORT_BACKUP_PHRASE',
  IMPORT_BACKUP_PHRASE_SUCCESS = 'IMPORT/IMPORT_BACKUP_PHRASE_SUCCESS',
  IMPORT_BACKUP_PHRASE_FAILURE = 'IMPORT/IMPORT_BACKUP_PHRASE_FAILURE',
  IMPORT_PHRASE_CHECK = 'IMPORT/IMPORT_PHRASE_CHECK',
  IMPORT_PHRASE_CHECK_RESULT = 'IMPORT/IMPORT_PHRASE_CHECK_RESULT',
  IMPORT_PHRASE_COMMIT = 'IMPORT/IMPORT_PHRASE_COMMIT',
  IMPORT_PHRASE_COMMIT_FAILURE = 'IMPORT/IMPORT_PHRASE_COMMIT_FAILURE',
  IMPORT_PHRASE_RESET = 'IMPORT/IMPORT_PHRASE_RESET',
}

export type ImportCheckStatus =
  | 'found'
  | 'zeroBalance'
  | 'checkFailed'
  | 'wrongWallet'
  | 'missingPhrase'

// None of the import phrase actions carry the phrase or a key: only the derived address.
export interface ImportPhraseCheckAction {
  type: Actions.IMPORT_PHRASE_CHECK
  useEmptyWallet: boolean
}

export const importPhraseCheck = (useEmptyWallet = false): ImportPhraseCheckAction => ({
  type: Actions.IMPORT_PHRASE_CHECK,
  useEmptyWallet,
})

export interface ImportPhraseCheckResultAction {
  type: Actions.IMPORT_PHRASE_CHECK_RESULT
  status: ImportCheckStatus
  address: string | null
}

export const importPhraseCheckResult = ({
  status,
  address,
}: {
  status: ImportCheckStatus
  address?: string | null
}): ImportPhraseCheckResultAction => ({
  type: Actions.IMPORT_PHRASE_CHECK_RESULT,
  status,
  address: address ?? null,
})

export interface ImportPhraseCommitAction {
  type: Actions.IMPORT_PHRASE_COMMIT
}

export const importPhraseCommit = (): ImportPhraseCommitAction => ({
  type: Actions.IMPORT_PHRASE_COMMIT,
})

export interface ImportPhraseCommitFailureAction {
  type: Actions.IMPORT_PHRASE_COMMIT_FAILURE
}

export const importPhraseCommitFailure = (): ImportPhraseCommitFailureAction => ({
  type: Actions.IMPORT_PHRASE_COMMIT_FAILURE,
})

export interface ImportPhraseResetAction {
  type: Actions.IMPORT_PHRASE_RESET
}

export const importPhraseReset = (): ImportPhraseResetAction => ({
  type: Actions.IMPORT_PHRASE_RESET,
})

export interface ImportBackupPhraseAction {
  type: Actions.IMPORT_BACKUP_PHRASE
  phrase: string
  useEmptyWallet: boolean
}

export const importBackupPhrase = (
  phrase: string,
  useEmptyWallet: boolean
): ImportBackupPhraseAction => ({
  type: Actions.IMPORT_BACKUP_PHRASE,
  phrase,
  useEmptyWallet,
})

export interface ImportBackupPhraseSuccessAction {
  type: Actions.IMPORT_BACKUP_PHRASE_SUCCESS
}

export const importBackupPhraseSuccess = (): ImportBackupPhraseSuccessAction => ({
  type: Actions.IMPORT_BACKUP_PHRASE_SUCCESS,
})

export interface ImportBackupPhraseFailureAction {
  type: Actions.IMPORT_BACKUP_PHRASE_FAILURE
}

export const importBackupPhraseFailure = (): ImportBackupPhraseFailureAction => ({
  type: Actions.IMPORT_BACKUP_PHRASE_FAILURE,
})

export type ActionTypes =
  | ImportBackupPhraseAction
  | ImportBackupPhraseSuccessAction
  | ImportBackupPhraseFailureAction
  | ImportPhraseCheckAction
  | ImportPhraseCheckResultAction
  | ImportPhraseCommitAction
  | ImportPhraseCommitFailureAction
  | ImportPhraseResetAction
