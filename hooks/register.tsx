import type { Register } from 'claude-code'

export type Term = { from: string; to: string }

// "a -> B; c" => [{from:'a',to:'B'},{from:'c',to:'[MASKED:TERM]'}]
export const parseTerms = (raw: unknown): Term[] =>
  (typeof raw === 'string' ? raw : '')
    .split(/[;\n]/)
    .map(x => x.trim())
    .filter(Boolean)
    .map(x => {
      const i = x.indexOf('->')
      const from = (i < 0 ? x : x.slice(0, i)).trim()
      const to = i < 0 ? '' : x.slice(i + 2).trim()
      return { from, to: to || '[MASKED:TERM]' }
    })
    .filter(t => t.from)
    .sort((a, b) => b.from.length - a.from.length)

const SECRET_FILE = /(^|\/)(\.env(\.[\w.-]+)?|id_(rsa|ed25519|ecdsa)|[^/]*\.pem|[^/]*\.p12|credentials\.json|\.npmrc|\.netrc)$/

const luhn = (digits: string): boolean => {
  let sum = 0
  let dbl = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48
    if (dbl) { d *= 2; if (d > 9) d -= 9 }
    sum += d
    dbl = !dbl
  }
  return sum % 10 === 0
}

const isTckn = (s: string): boolean => {
  if (!/^[1-9]\d{10}$/.test(s)) return false
  const d = s.split('').map(Number)
  const g = (i: number): number => d[i] ?? 0
  const odd = g(0) + g(2) + g(4) + g(6) + g(8)
  const even = g(1) + g(3) + g(5) + g(7)
  const c10 = (((odd * 7 - even) % 10) + 10) % 10
  const c11 = d.slice(0, 10).reduce((x, y) => x + y, 0) % 10
  return g(9) === c10 && g(10) === c11
}

const esc = (s: string) =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[iİıI]/g, '[iİıI]')

export const maskText = (input: string, terms: readonly Term[] = []): string => {
  let t = input
  const tag = (k: string) => `[MASKED:${k}]`

  t = t.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, tag('PRIVATE_KEY'))
  t = t.replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b/g, tag('JWT'))
  t = t.replace(/\b(?:sk-ant-[\w-]{16,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[\w]{30,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[\w-]{35})\b/g, tag('API_KEY'))
  t = t.replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, `$1${tag('TOKEN')}`)
  t = t.replace(
    /\b((?:[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[A-Z0-9_]*)\s*[=:]\s*["']?)([^\s"']{6,})/gi,
    `$1${tag('SECRET')}`,
  )
  const KW = '(?:[şŞsS][iİıI]fre\\p{L}*|parola\\p{L}*|pin|password|passwd|pass|pwd|secret|token)'
  t = t.replace(new RegExp(`(?<![\\p{L}\\d_])(${KW}\\s*[:=]\\s*["']?)([^\\s"']{4,})`, 'giu'), `$1${tag('SECRET')}`)
  t = t.replace(new RegExp(`(?<![\\p{L}\\d_])(${KW}[ \\t]+["']?)(?=[^\\s"']*\\d)([^\\s"']{4,})`, 'giu'), `$1${tag('SECRET')}`)
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, tag('EMAIL'))
  t = t.replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, m =>
    m.replace(/\s/g, '').length >= 15 ? tag('IBAN') : m,
  )
  t = t.replace(/\b(?:\d[ -]?){12,18}\d\b/g, m => {
    const digits = m.replace(/[^\d]/g, '')
    return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? tag('CARD') : m
  })
  t = t.replace(/(?<!\d)\d{11}(?!\d)/g, m => (isTckn(m) ? tag('TCKN') : m))
  t = t.replace(/(?<![\w])(?:\+90|0090|0)?[ -]?\(?5\d{2}\)?[ -]?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)/g, tag('PHONE'))
  t = t.replace(/(?<![\w])\+\d{1,3}[ -]?\(?\d{2,4}\)?(?:[ -]?\d{2,4}){2,4}(?!\d)/g, tag('PHONE'))

  for (const term of terms) {
    t = t.replace(new RegExp(esc(term.from), 'giu'), () => term.to)
  }
  return t
}

export const register: Register = (on, options) => {
  const terms = parseTerms(options.terms)

  // 1) Modele giden prompt
  on('prompt.submit', ($, e, next) => {
    if (e.command) return next(e)
    const text = maskText(e.text, terms)
    if (text !== e.text) $.ui.toast('mask: hassas veri maskelendi')
    return next({ ...e, text })
  })

  // 2) Gizli dosyaları okuma/yazma ve Bash ile erişimi engelle
  const guard = (path: string) =>
    SECRET_FILE.test(path) ? { deny: `mask: ${path} gizli dosya olarak korunuyor.` } : undefined

  on('tool.call', { tool: 'Read' }, ($, e, next) => guard(e.file_path) ?? next(e))
  on('tool.call', { tool: 'Edit' }, ($, e, next) => guard(e.file_path) ?? next(e))
  on('tool.call', { tool: 'Write' }, ($, e, next) => guard(e.file_path) ?? next(e))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (/(^|[\s/"'=])\.env(\.[\w.-]+)?(?=$|[\s"';|&)])|\bid_(rsa|ed25519)\b/.test(e.command)) {
      return { deny: 'mask: komut gizli bir dosyaya (.env / özel anahtar) dokunuyor.' }
    }
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) return ran
    const r = ran.result as { stdout?: string; stderr?: string }
    return {
      ...ran,
      result: {
        ...r,
        stdout: typeof r.stdout === 'string' ? maskText(r.stdout, terms) : r.stdout,
        stderr: typeof r.stderr === 'string' ? maskText(r.stderr, terms) : r.stderr,
      },
    } as typeof ran
  })
}
