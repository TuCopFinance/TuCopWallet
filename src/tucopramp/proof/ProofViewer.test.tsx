import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import * as React from 'react'
import { Provider } from 'react-redux'
import { getProofFile } from 'src/tucopramp/api'
import ProofViewer, { allowPdfViewerLoad } from 'src/tucopramp/proof/ProofViewer'
import { TucopRampError } from 'src/tucopramp/types'
import Logger from 'src/utils/Logger'
import { createMockStore } from 'test/utils'

jest.mock('src/tucopramp/api', () => ({
  ...jest.requireActual('src/tucopramp/api'),
  getProofFile: jest.fn(),
}))
jest.mock('src/web3/contracts', () => ({ getKeychainAccounts: jest.fn(async () => ({})) }))
jest.mock('src/utils/Logger')

const USER = '0x8f51dc0791cdddce08052fff939eb7cf0c17856'

function apiError(httpStatus: number, code: string) {
  return new TucopRampError({ httpStatus, code, message: code, envelope: { code } })
}

function renderViewer(visible = true) {
  const onClose = jest.fn()
  const store = createMockStore({ web3: { account: USER } })
  const view = render(
    <Provider store={store}>
      <ProofViewer orderId="ord-1" kind="user_incoming" visible={visible} onClose={onClose} />
    </Provider>
  )
  return { ...view, onClose }
}

describe('ProofViewer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('loads nothing while closed', () => {
    renderViewer(false)
    expect(getProofFile).not.toHaveBeenCalled()
  })

  it('shows the loading state, then the image from the bytes', async () => {
    let resolve: (value: { contentType: string; base64: string }) => void = () => undefined
    jest.mocked(getProofFile).mockReturnValue(new Promise((r) => (resolve = r)))
    const { findByTestId, getByTestId } = renderViewer()

    expect(getByTestId('ProofViewer/Loading')).toBeTruthy()
    await act(async () => resolve({ contentType: 'image/png', base64: 'iVBO' }))
    const image = await findByTestId('ProofViewer/Image')
    expect(image.props.source).toEqual({ uri: 'data:image/png;base64,iVBO' })
    expect(jest.mocked(getProofFile).mock.calls[0].slice(1)).toEqual(['ord-1', 'user_incoming'])
  })

  it('says when there is no receipt yet and loads again on retry', async () => {
    jest
      .mocked(getProofFile)
      .mockRejectedValueOnce(apiError(404, 'proof_not_found'))
      .mockResolvedValueOnce({ contentType: 'image/jpeg', base64: '/9j/' })
    const { findByTestId, getByTestId } = renderViewer()

    expect(await findByTestId('ProofViewer/Missing')).toBeTruthy()
    fireEvent.press(getByTestId('ProofViewer/Retry'))
    expect(await findByTestId('ProofViewer/Image')).toBeTruthy()
    expect(getProofFile).toHaveBeenCalledTimes(2)
  })

  it('shows an error with retry on a failed load, without logging the file', async () => {
    jest.mocked(getProofFile).mockRejectedValueOnce(apiError(502, 'upstream_error'))
    const { findByTestId } = renderViewer()

    expect(await findByTestId('ProofViewer/Error')).toBeTruthy()
    expect(await findByTestId('ProofViewer/Retry')).toBeTruthy()
    expect(Logger.warn).toHaveBeenCalledWith(
      'tucopramp/proof',
      'proof file user_incoming failed: upstream_error'
    )
  })

  it('treats a file type it cannot show as an error', async () => {
    jest
      .mocked(getProofFile)
      .mockResolvedValueOnce({ contentType: 'text/html', base64: 'PGgxPg==' })
    const { findByTestId, queryByTestId } = renderViewer()

    expect(await findByTestId('ProofViewer/Error')).toBeTruthy()
    expect(queryByTestId('ProofViewer/Image')).toBeNull()
    expect(queryByTestId('ProofViewer/Pdf')).toBeNull()
  })

  it('shows the error when the image cannot be drawn', async () => {
    jest.mocked(getProofFile).mockResolvedValueOnce({ contentType: 'image/heic', base64: 'AAAA' })
    const { findByTestId } = renderViewer()

    fireEvent(await findByTestId('ProofViewer/Image'), 'error')
    expect(await findByTestId('ProofViewer/Error')).toBeTruthy()
  })

  it('draws a PDF in a locked-down local page', async () => {
    jest
      .mocked(getProofFile)
      .mockResolvedValueOnce({ contentType: 'application/pdf', base64: 'JVBERi0=' })
    const { findByTestId } = renderViewer()

    const pdf = await findByTestId('ProofViewer/Pdf')
    expect(pdf.props.source.baseUrl).toBe('about:blank')
    expect(pdf.props.source.html).toContain('JVBERi0=')
    expect(pdf.props.originWhitelist).toEqual(['about:blank'])
    expect(pdf.props.allowFileAccess).toBe(false)
    expect(pdf.props.setSupportMultipleWindows).toBe(false)
    expect(pdf.props.cacheEnabled).toBe(false)
  })

  it('shows the error when the PDF page reports it could not draw the file', async () => {
    jest
      .mocked(getProofFile)
      .mockResolvedValueOnce({ contentType: 'application/pdf', base64: 'JVBERi0=' })
    const { findByTestId } = renderViewer()

    const pdf = await findByTestId('ProofViewer/Pdf')
    await act(async () => pdf.props.onMessage({ nativeEvent: { data: 'error' } }))
    expect(await findByTestId('ProofViewer/Error')).toBeTruthy()
  })

  it('closes', async () => {
    jest.mocked(getProofFile).mockResolvedValueOnce({ contentType: 'image/png', base64: 'iVBO' })
    const { findByTestId, onClose } = renderViewer()

    fireEvent.press(await findByTestId('ProofViewer/Close'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})

describe('allowPdfViewerLoad', () => {
  it('only lets the local page load', () => {
    const request = (url: string) => ({ url }) as Parameters<typeof allowPdfViewerLoad>[0]
    expect(allowPdfViewerLoad(request('about:blank'))).toBe(true)
    expect(allowPdfViewerLoad(request('https://example.com'))).toBe(false)
    expect(allowPdfViewerLoad(request('file:///etc/hosts'))).toBe(false)
    expect(allowPdfViewerLoad(request('javascript:alert(1)'))).toBe(false)
  })
})
