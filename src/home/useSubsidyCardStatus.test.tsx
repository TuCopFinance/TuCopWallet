import { act, renderHook, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { AppState } from 'src/app/actions'
import { useSubsidyCardStatus } from 'src/home/useSubsidyCardStatus'
import { createMockStore } from 'test/utils'
import { mockAccount } from 'test/values'

const mockGetUBIStatus = jest.fn()
const mockGetLastKnownClaim = jest.fn()
jest.mock('src/subsidies/ReFiColombiaSubsidiesContract', () => ({
  __esModule: true,
  default: {
    getUBIStatus: (...args: unknown[]) => mockGetUBIStatus(...args),
    getLastKnownClaim: (...args: unknown[]) => mockGetLastKnownClaim(...args),
  },
}))

function renderStatus() {
  const store = createMockStore({
    app: { appState: AppState.Active },
    web3: { account: mockAccount },
  })
  return renderHook(() => useSubsidyCardStatus(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

describe('useSubsidyCardStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetLastKnownClaim.mockReturnValue(null)
  })

  it('says claimable only after a successful read says so', async () => {
    mockGetUBIStatus.mockResolvedValue({ isBeneficiary: true, hasClaimedThisWeek: false })
    const { result } = renderStatus()
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('claimable'))
    expect(result.current.updating).toBe(false)
  })

  it('says claimed when this week was claimed', async () => {
    mockGetUBIStatus.mockResolvedValue({ isBeneficiary: true, hasClaimedThisWeek: true })
    const { result } = renderStatus()
    await waitFor(() => expect(result.current.status).toBe('claimed'))
  })

  it('says not a beneficiary when the wallet is not in the program', async () => {
    mockGetUBIStatus.mockResolvedValue({ isBeneficiary: false, hasClaimedThisWeek: false })
    const { result } = renderStatus()
    await waitFor(() => expect(result.current.status).toBe('notBeneficiary'))
  })

  it('shows an error with a retry when the read fails, and retries on demand', async () => {
    mockGetUBIStatus.mockRejectedValueOnce(new Error('subsidy status read timed out'))
    const { result } = renderStatus()
    await waitFor(() => expect(result.current.status).toBe('error'))
    mockGetUBIStatus.mockResolvedValue({ isBeneficiary: true, hasClaimedThisWeek: true })
    await act(async () => result.current.retry())
    await waitFor(() => expect(result.current.status).toBe('claimed'))
  })

  it('starts from a claim still inside its week and marks it as updating', async () => {
    mockGetLastKnownClaim.mockReturnValue({ isBeneficiary: true, hasClaimedThisWeek: true })
    let answer: (value: unknown) => void = () => undefined
    mockGetUBIStatus.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderStatus()
    expect(result.current.status).toBe('claimed')
    await waitFor(() => expect(result.current.updating).toBe(true))
    await act(async () => answer({ isBeneficiary: true, hasClaimedThisWeek: true }))
    expect(result.current.status).toBe('claimed')
    expect(result.current.updating).toBe(false)
  })
})
