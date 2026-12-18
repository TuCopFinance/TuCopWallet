import { RootState } from 'src/redux/reducers'

export const importStatusSelector = (state: RootState) => state.imports.importStatus
export const checkedAddressSelector = (state: RootState) => state.imports.checkedAddress
