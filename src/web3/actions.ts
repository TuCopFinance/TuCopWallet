export enum Actions {
  SET_ACCOUNT = 'WEB3/SET_ACCOUNT',
  CLEAR_ACCOUNT = 'WEB3/CLEAR_ACCOUNT',
}

export interface SetAccountAction {
  type: Actions.SET_ACCOUNT
  address: string
}

export interface ClearAccountAction {
  type: Actions.CLEAR_ACCOUNT
}

export type ActionTypes = SetAccountAction | ClearAccountAction

export const setAccount = (address: string): SetAccountAction => {
  return {
    type: Actions.SET_ACCOUNT,
    address: address.toLowerCase(),
  }
}

// Only used to undo an account that a failed restore created in the same run.
export const clearAccount = (): ClearAccountAction => ({
  type: Actions.CLEAR_ACCOUNT,
})
