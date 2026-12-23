import { MAX_PDF_PAGES, PDF_VIEWER_CSP, pdfViewerHtml } from 'src/tucopramp/proof/pdfViewerHtml'

describe('pdfViewerHtml', () => {
  const html = pdfViewerHtml('JVBERi0xLjc=')

  it('blocks the network and only runs its own inline code', () => {
    expect(html).toContain(`content="${PDF_VIEWER_CSP}"`)
    expect(PDF_VIEWER_CSP).toContain("default-src 'none'")
    expect(PDF_VIEWER_CSP).not.toMatch(/connect-src|https?:/)
    expect(html).not.toMatch(/https?:\/\//)
  })

  it('opens the PDF from the bytes with eval and forms off and links not drawn', () => {
    expect(html).toContain('atob("JVBERi0xLjc=")')
    expect(html).toContain('isEvalSupported: false')
    expect(html).toContain('enableXfa: false')
    expect(html).toContain('annotationMode: lib.AnnotationMode.DISABLE')
    expect(html).toContain(`Math.min(pdf.numPages, ${MAX_PDF_PAGES})`)
  })

  it('keeps embedded text from closing the script block', () => {
    const tricky = pdfViewerHtml('</script><script>alert(1)</script>')
    expect(tricky).not.toContain('</script><script>alert(1)')
    expect(tricky.match(/<\/script>/g)).toHaveLength(1)
  })
})
