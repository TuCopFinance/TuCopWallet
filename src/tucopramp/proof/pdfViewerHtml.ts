import pdfjsLib from 'src/tucopramp/proof/pdfjsLib.pdfjs'
import pdfjsWorker from 'src/tucopramp/proof/pdfjsWorker.pdfjs'

export const MAX_PDF_PAGES = 20
const MAX_PIXEL_RATIO = 2

export type PdfViewerMessage = 'rendered' | 'done' | 'error'

export const PDF_VIEWER_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; " +
  "style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:"

// Inside a <script> block a JSON string is a JS literal; escaping "<" keeps
// "</script>" in the embedded code from closing the block early.
function scriptLiteral(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

// A self-contained page that draws a PDF with the bundled pdf.js build. The
// file comes in as base64 inside the page: the page loads nothing from the
// network (the CSP blocks it), and PDF scripts, forms and links are never run.
export function pdfViewerHtml(base64: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PDF_VIEWER_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4">
<style>
html, body { margin: 0; padding: 0; background: transparent; }
canvas { display: block; width: 100%; height: auto; margin: 0 0 8px; background: #fff; }
</style>
</head>
<body>
<div id="pages"></div>
<script type="module">
const send = (type) => window.ReactNativeWebView.postMessage(type);
const blobUrl = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
try {
  const workerUrl = blobUrl(${scriptLiteral(pdfjsWorker)});
  const lib = await import(blobUrl(${scriptLiteral(pdfjsLib)}));
  // No Worker: a WebView page loaded from a string has an opaque origin that
  // cannot start workers, so pdf.js runs its worker code on this thread.
  lib.GlobalWorkerOptions.workerSrc = workerUrl;
  const raw = atob(${scriptLiteral(base64)});
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  const pdf = await lib.getDocument({
    data,
    isEvalSupported: false,
    enableXfa: false,
    useSystemFonts: true,
    disableAutoFetch: true,
    disableStream: true,
    stopAtErrors: false,
    verbosity: 0,
  }).promise;
  const container = document.getElementById('pages');
  const width = document.documentElement.clientWidth || window.innerWidth;
  const ratio = Math.min(window.devicePixelRatio || 1, ${MAX_PIXEL_RATIO});
  const pages = Math.min(pdf.numPages, ${MAX_PDF_PAGES});
  for (let n = 1; n <= pages; n++) {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    container.appendChild(canvas);
    await page.render({
      canvasContext: canvas.getContext('2d'),
      viewport,
      annotationMode: lib.AnnotationMode.DISABLE,
    }).promise;
    if (n === 1) send('rendered');
  }
  send('done');
} catch (e) {
  send('error');
}
</script>
</body>
</html>`
}
