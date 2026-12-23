// Turns a `.pdfjs` stub (one line: `pdfjs-dist@<version> <file in the package>`)
// into a module that exports that pdf.js build file as a string. The P2P proof
// viewer hands the string to a local WebView, so pdf.js ships inside the app
// bundle and is never fetched from the network. The stub pins the version, so
// Metro's transform cache follows a pdfjs-dist upgrade.
const fs = require('fs')
const path = require('path')
const svgTransformer = require('react-native-svg-transformer')

const STUB = /^pdfjs-dist@(\S+) (legacy\/build\/[\w.-]+\.mjs)$/

function pdfjsModuleSource(stub, filename) {
  const match = STUB.exec(stub.trim())
  if (!match) {
    throw new Error(`${filename}: expected "pdfjs-dist@<version> legacy/build/<file>.mjs"`)
  }
  const [, version, file] = match
  const packageDir = path.dirname(require.resolve('pdfjs-dist/package.json'))
  const installed = require(path.join(packageDir, 'package.json')).version
  if (installed !== version) {
    throw new Error(`${filename}: pins pdfjs-dist@${version} but ${installed} is installed`)
  }
  const code = fs.readFileSync(path.join(packageDir, file), 'utf8')
  return `module.exports = ${JSON.stringify(code)};\n`
}

module.exports.transform = function transform({ src, filename, options }) {
  if (filename.endsWith('.pdfjs')) {
    return svgTransformer.transform({ src: pdfjsModuleSource(src, filename), filename, options })
  }
  return svgTransformer.transform({ src, filename, options })
}

module.exports.pdfjsModuleSource = pdfjsModuleSource
