import { ProviderFeedInfo, ProviderLogos } from 'src/fiatExchanges/reducer'

export enum Actions {
  ASSIGN_PROVIDER_TO_TX_HASH = 'FIAT_EXCHANGES/ASSIGN_PROVIDER_TO_TX_HASH',
  SET_PROVIDER_LOGOS = 'SET_PROVIDER_LOGOS',
}

export interface AssignProviderToTxHashAction {
  type: Actions.ASSIGN_PROVIDER_TO_TX_HASH
  txHash: string
  displayInfo: ProviderFeedInfo
}

export const assignProviderToTxHash = (
  txHash: string,
  displayInfo: ProviderFeedInfo
): AssignProviderToTxHashAction => ({
  type: Actions.ASSIGN_PROVIDER_TO_TX_HASH,
  txHash,
  displayInfo,
})

export interface SetProviderLogos {
  type: Actions.SET_PROVIDER_LOGOS
  providerLogos: ProviderLogos
}

export const setProviderLogos = (providerLogos: ProviderLogos): SetProviderLogos => ({
  type: Actions.SET_PROVIDER_LOGOS,
  providerLogos,
})

export type ActionTypes = AssignProviderToTxHashAction | SetProviderLogos
