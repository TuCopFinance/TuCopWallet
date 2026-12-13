import {
  Actions as AccountActions,
  CancelCreateOrRestoreAccountAction,
  ClearStoredAccountAction,
} from 'src/account/actions'
import { Actions, ActionTypes } from 'src/import/actions'

export type ImportStatus =
  | 'idle'
  | 'checking'
  | 'checkFailed'
  | 'zeroBalance'
  | 'wrongWallet'
  | 'missingPhrase'
  | 'found'
  | 'restoring'
  | 'restoreFailed'

interface State {
  isImportingWallet: boolean
  importStatus: ImportStatus
  checkedAddress: string | null
}

const initialState: State = {
  isImportingWallet: false,
  importStatus: 'idle',
  checkedAddress: null,
}

export const reducer = (
  state: State | undefined = initialState,
  action: ActionTypes | CancelCreateOrRestoreAccountAction | ClearStoredAccountAction
): State => {
  switch (action.type) {
    case Actions.IMPORT_BACKUP_PHRASE:
      return {
        ...state,
        isImportingWallet: true,
      }
    case Actions.IMPORT_BACKUP_PHRASE_SUCCESS:
      return {
        ...state,
        isImportingWallet: false,
        importStatus: 'idle',
        checkedAddress: null,
      }
    case Actions.IMPORT_BACKUP_PHRASE_FAILURE:
      return {
        ...state,
        isImportingWallet: false,
      }
    case Actions.IMPORT_PHRASE_CHECK:
      return {
        ...state,
        importStatus: 'checking',
        checkedAddress: null,
      }
    case Actions.IMPORT_PHRASE_CHECK_RESULT:
      return {
        ...state,
        importStatus: action.status,
        checkedAddress: action.address,
      }
    case Actions.IMPORT_PHRASE_COMMIT:
      return {
        ...state,
        importStatus: 'restoring',
      }
    case Actions.IMPORT_PHRASE_COMMIT_FAILURE:
      return {
        ...state,
        importStatus: 'restoreFailed',
      }
    case Actions.IMPORT_PHRASE_RESET:
    case AccountActions.CANCEL_CREATE_OR_RESTORE_ACCOUNT:
    case AccountActions.CLEAR_STORED_ACCOUNT:
      return {
        ...state,
        importStatus: 'idle',
        checkedAddress: null,
      }
    default:
      return state
  }
}
