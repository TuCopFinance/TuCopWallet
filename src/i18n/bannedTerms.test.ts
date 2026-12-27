interface Rule {
  pattern: string
  why: string
}

interface BannedTerms {
  phrases: Rule[]
  words: Rule[]
  tickerLabels: string[]
  allow: Record<string, string>
}

const banned: BannedTerms = require('./bannedTerms.json')
const locales: Record<string, unknown> = {
  base: require('../../locales/base/translation.json'),
  'es-419': require('../../locales/es-419/translation.json'),
}

function flatten(node: unknown, path: string, out: Array<[string, string]>) {
  if (typeof node === 'string') {
    out.push([path, node])
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flatten(value, path ? `${path}.${key}` : key, out)
    }
  }
}

function texts(locale: string) {
  const out: Array<[string, string]> = []
  flatten(locales[locale], '', out)
  return out.filter(([path]) => !(`${locale}:${path}` in banned.allow))
}

function offenders(locale: string, check: (text: string) => string | null) {
  return texts(locale).flatMap(([path, text]) => {
    const why = check(text)
    return why ? [`${locale}:${path}: ${why}`] : []
  })
}

const phrases = banned.phrases.map((rule) => ({
  regex: new RegExp(rule.pattern, 'i'),
  why: rule.why,
}))
const words = banned.words.map((rule) => ({
  regex: new RegExp(`\\b${rule.pattern}\\b`),
  why: rule.why,
}))
// A "$" must carry its currency (COP$ or US$). "$t(" nests another key and "${" is not money.
const BARE_DOLLAR = /(?<!COP|US)\$(?!t\(|\{)/

describe.each(Object.keys(locales))('locale %s', (locale) => {
  it('has no banned phrase', () => {
    expect(
      offenders(locale, (text) => phrases.find(({ regex }) => regex.test(text))?.why ?? null)
    ).toEqual([])
  })

  it('names no provider and no old ticker', () => {
    expect(
      offenders(locale, (text) => words.find(({ regex }) => regex.test(text))?.why ?? null)
    ).toEqual([])
  })

  it('writes every "$" as COP$ or US$', () => {
    expect(offenders(locale, (text) => (BARE_DOLLAR.test(text) ? 'bare $' : null))).toEqual([])
  })

  it('never uses a bare ticker as a label', () => {
    expect(
      offenders(locale, (text) =>
        banned.tickerLabels.includes(text.trim()) ? 'ticker as label' : null
      )
    ).toEqual([])
  })
})

it('allows only keys that exist', () => {
  const known = new Set(
    Object.keys(locales).flatMap((locale) => {
      const out: Array<[string, string]> = []
      flatten(locales[locale], '', out)
      return out.map(([path]) => `${locale}:${path}`)
    })
  )
  expect(Object.keys(banned.allow).filter((key) => !known.has(key))).toEqual([])
})
