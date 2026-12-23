// eslint-disable-next-line @typescript-eslint/no-var-requires
const { pdfjsModuleSource } = require('../../../metro.pdfjsTransformer')

describe('metro pdfjs transformer', () => {
  const version: string = require('pdfjs-dist/package.json').version

  it('exports the pinned pdf.js build file as a string', () => {
    const source: string = pdfjsModuleSource(
      `pdfjs-dist@${version} legacy/build/pdf.min.mjs\n`,
      'lib.pdfjs'
    )
    const module = { exports: '' }
    // eslint-disable-next-line no-new-func
    new Function('module', source)(module)
    expect(module.exports).toContain('getDocument')
    expect(module.exports.length).toBeGreaterThan(100_000)
  })

  it('refuses a stub that pins another version', () => {
    expect(() => pdfjsModuleSource('pdfjs-dist@0.0.1 legacy/build/pdf.min.mjs', 'x.pdfjs')).toThrow(
      /pins pdfjs-dist@0.0.1/
    )
  })

  it('refuses any other file', () => {
    expect(() => pdfjsModuleSource(`pdfjs-dist@${version} ../../package.json`, 'x.pdfjs')).toThrow(
      /expected/
    )
  })

  it('pins the installed version in both stubs', () => {
    const fs = require('fs')
    for (const stub of ['pdfjsLib.pdfjs', 'pdfjsWorker.pdfjs']) {
      const text: string = fs.readFileSync(`${__dirname}/${stub}`, 'utf8')
      expect(text.startsWith(`pdfjs-dist@${version} `)).toBe(true)
    }
  })
})
