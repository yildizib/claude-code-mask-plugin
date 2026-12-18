import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Rule } from '../types'

const PANE = 'mask'
const STORE_KEY = 'rules'

// Change the tag when Rule changes: it declines what an earlier version stored.
const rulesAtom = atom({ plugin: 'mask', key: 'rules' } as const, [], { shape: 'rules-1' })
const nonce = atom({ plugin: 'mask', key: 'nonce' } as const, 0)

// "a -> B; c" => term rules (the userConfig field)
export const parseTerms = (raw: unknown): Rule[] =>
  (typeof raw === 'string' ? raw : '')
    .split(/[;\n]/)
    .map(x => x.trim())
    .filter(Boolean)
    .map(x => parseEntry(x))
    .filter((r): r is Rule => typeof r !== 'string')

// "ali veli -> MÜŞTERİ_1", "Proje Atlas", "/ABC-\d+/ -> [PROJE]"
export const parseEntry = (raw: string): Rule | string => {
  const text = raw.trim()
  const i = text.indexOf('->')
  const from = (i < 0 ? text : text.slice(0, i)).trim()
  const to = (i < 0 ? '' : text.slice(i + 2).trim()) || '[MASKED:TERM]'
  if (!from) return 'boş kural'
  const m = /^\/(.+)\/([a-z]*)$/.exec(from)
  if (m === null) return { kind: 'term', from, to }
  try {
    const re = new RegExp(m[1] ?? '', 'u')
    if (re.test('')) return 'desen boş metinle eşleşiyor'
  } catch (err) {
    return `geçersiz desen: ${(err as Error).message}`
  }
  return { kind: 'pattern', from, to }
}

const compile = (r: Rule): RegExp | undefined => {
  try {
    if (r.kind === 'term') return new RegExp(esc(r.from), 'giu')
    const m = /^\/(.+)\/([a-z]*)$/.exec(r.from)
    if (m === null) return undefined
    const flags = new Set(`${m[2] ?? ''}gu`.split(''))
    return new RegExp(m[1] ?? '', [...flags].join(''))
  } catch {
    return undefined
  }
}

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

// Turkish letters may arrive broken from PDFs (İ, ı, Ş ... become "?"), so keyword letters accept "?" too.
const TWMAP: Record<string, string> = {
  i: '[iİıI?]', ı: '[iİıI?]', s: '[sşSŞ?]', ş: '[sşSŞ?]', g: '[gğGĞ?]', ğ: '[gğGĞ?]',
  c: '[cçCÇ?]', ç: '[cçCÇ?]', o: '[oöOÖ?]', ö: '[oöOÖ?]', u: '[uüUÜ?]', ü: '[uüUÜ?]',
}
const tw = (w: string) =>
  w.replace(/[a-zçğıöşü]/gi, c => TWMAP[c.toLowerCase()] ?? c).replace(/ /g, '\\s+')
const alt = (words: string[]) => words.map(tw).join('|')

const BLOCK_HEAD = new RegExp(
  `^[ \\t]*(?:${alt(['fatura sahibi', 'fatura adresi', 'teslimat adresi', 'alici', 'gonderici', 'musteri bilgileri', 'bill to', 'ship to', 'sold to', 'billing address', 'shipping address', 'customer'])})[ \\t]*:?[ \\t]*$`,
  'iu',
)
const BLOCK_STOP = new RegExp(
  `^\\s*(?:${alt(['vergi', 'tax', 'aciklama', 'description', 'defter', 'toplam', 'tarih', 'fatura no', 'odeme', 'urun', 'miktar', 'total', 'item', 'qty'])})`,
  'iu',
)

// "FATURA SAHİBİ" gibi bir başlıktan sonra gelen ad ve adres satırlarını tek etiketle değiştirir.
const maskBlocks = (text: string): string => {
  const lines = text.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i] ?? '')
    if (!BLOCK_HEAD.test(lines[i] ?? '')) continue
    let j = i + 1
    while (j < lines.length && j - i <= 5) {
      const l = (lines[j] ?? '').trim()
      if (l === '' || l.length > 80 || BLOCK_STOP.test(l) || l.includes('[MASKED:')) break
      j++
    }
    if (j > i + 1) {
      out.push('[MASKED:CONTACT]')
      i = j - 1
    }
  }
  return out.join('\n')
}

const NAME_LABEL = new RegExp(
  `((?:^|[\\s,;(|])(?:${alt(['ad soyad', 'adi soyadi', 'musteri', 'musteri adi', 'alici', 'gonderen', 'hesap sahibi', 'kart sahibi', 'fatura sahibi', 'teslim alan', 'customer name', 'customer', 'full name', 'recipient', 'account holder', 'card holder'])})[ \\t]*[:=][ \\t]*)([^\\n]{1,60})`,
  'gimu',
)
const NAME_WORDS = /^[\p{Lu}?][\p{L}'.-]*(?:[ \t]+[\p{Lu}?][\p{L}'.-]*){0,2}/u
const ADDR_LABEL = new RegExp(`((?:^|[\\s,;(|])(?:${alt(['adres', 'address', 'teslimat adresi', 'fatura adresi', 'ev adresi', 'is adresi'])})\\p{L}*[ \\t]*[:=][ \\t]*)([^\\n]{3,140})`, 'gimu')
const STREET = new RegExp(
  `[\\p{Lu}\\d][\\p{L}\\d.'-]*(?:[ \\t]+[\\p{L}\\d.'-]+){0,3}[ \\t]+(?:[Mm]ah(?:alle(?:si)?)?|MAH|[Cc]ad(?:de(?:si)?)?|CAD|[Ss]ok(?:ak|a[gğ][ıi?])?|SOK|SOKAK|[Bb]ulvar[ıi?]|BULVAR|[Bb]lv)\\.?(?![\\p{L}])[^\\n]*`,
  'gu',
)
const ID_LABEL = new RegExp(
  `((?:${alt(['musteri', 'abone', 'hesap', 'sozlesme', 'police', 'sicil', 'sgk', 'ehliyet', 'mersis', 'tesisat', 'hasta', 'protokol'])})[ \\t]*(?:${alt(['no', 'numarasi'])})\\.?[ \\t]*[:=]?[ \\t]*)([A-Z0-9][A-Z0-9-]{4,})`,
  'giu',
)
const USER_LABEL = new RegExp(`((?:${alt(['kullanici adi', 'username', 'user name'])})[ \\t]*[:=][ \\t]*["']?)[^\\s"',;]{2,}`, 'giu')

// Etiketli ad/adres, hesap numaraları, MAC, cüzdan, koordinat gibi ek veri türleri.
const maskMore = (input: string): string => {
  const tag = (k: string) => `[MASKED:${k}]`
  let t = maskBlocks(input)
  t = t.replace(NAME_LABEL, (all, lead: string, value: string) => {
    const m = NAME_WORDS.exec(value)
    return m === null ? all : `${lead}${tag('PERSON')}${value.slice(m[0].length)}`
  })
  t = t.replace(ADDR_LABEL, (_all, lead: string) => `${lead}${tag('ADDRESS')}`)
  t = t.replace(STREET, tag('ADDRESS'))
  t = t.replace(/((?:posta\s*kodu|zip(?:\s*code)?|postal\s*code)\s*[:=]?\s*)\d{5}(?!\d)/giu, `$1${tag('ADDRESS')}`)
  t = t.replace(ID_LABEL, (all, lead: string, value: string) => (/\d/.test(value) ? `${lead}${tag('ID')}` : all))
  t = t.replace(USER_LABEL, `$1${tag('USER')}`)
  t = t.replace(/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g, tag('MAC'))
  t = t.replace(/\b0x[a-fA-F0-9]{40}\b|\bbc1[a-z0-9]{25,60}\b/g, tag('WALLET'))
  t = t.replace(/(?<![\d.])-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}(?![\d.])/g, tag('LOCATION'))
  t = t.replace(/\b((?:[Ss]wift|SWIFT|[Bb]ic|BIC)(?:\s*(?:kodu|code))?\s*[:=]?\s*)[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g, `$1${tag('BIC')}`)
  t = t.replace(/([?&](?:token|access_token|api_?key|key|sig|signature|secret|password|pwd|auth)=)[^&\s"']{6,}/gi, `$1${tag('SECRET')}`)
  t = t.replace(/((?:son\s*kullanma|skt|expiry|exp\s*date|expires?)\s*(?:tarihi)?\s*[:=]?\s*)(?:0[1-9]|1[0-2])\s*[/-]\s*(?:\d{2}|\d{4})(?!\d)/giu, `$1${tag('EXPIRY')}`)
  return t
}

export const maskText = (input: string, rules: readonly Rule[] = []): string => {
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
  t = t.replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s:@\/]+:)[^\s@\/]+@/gi, `$1${tag('PASSWORD')}@`)
  t = t.replace(/\b(?:[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{36}|SG\.[\w-]{16,}\.[\w-]{16,}|glpat-[\w-]{20,}|hf_[A-Za-z0-9]{30,}|ya29\.[\w-]{20,}|SK[0-9a-f]{32})\b/g, tag('API_KEY'))
  t = t.replace(/https:\/\/hooks\.slack\.com\/services\/[\w\/]+/g, tag('WEBHOOK'))
  t = t.replace(/(?<![\d.])(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.]*\d)/g, tag('IP'))
  t = t.replace(/(vergi\s*(?:kimlik\s*)?(?:no|numaras[ıi])\s*[:=]?\s*)\d{10}(?!\d)/giu, `$1${tag('VKN')}`)
  t = t.replace(/\b(cvv2?|cvc|güvenlik kodu)(\s*[:=]?\s*)\d{3,4}(?!\d)/giu, `$1$2${tag('CVV')}`)
  t = t.replace(/(pasaport\s*(?:no|numaras[ıi])?\s*[:=]?\s*)[A-Z]\d{7,8}(?!\d)/giu, `$1${tag('PASSPORT')}`)
  t = t.replace(/(plaka\s*[:=]?\s*)\d{2}\s?[A-ZÇĞİÖŞÜ]{1,3}\s?\d{2,4}(?!\d)/giu, `$1${tag('PLATE')}`)
  // Parasal bilgi: anahtar kelime + tutar (birim varsa ya da 4+ hane)
  t = t.replace(
    /((?<![\p{L}\d])(?:maaş\p{L}*|maas\p{L}*|ücret\p{L}*|ucret\p{L}*|gelir\p{L}*|bakiye\p{L}*|ciro\p{L}*|hasılat\p{L}*|kazanç\p{L}*|prim\p{L}*|borç\p{L}*|borc\p{L}*|alacak\p{L}*|alacağ\p{L}*|limit\p{L}*|satış\s+(?:rakam\p{L}*|tutar\p{L}*|hasılat\p{L}*|ciro\p{L}*)|satışlar\p{L}*|salary|balance|revenue|turnover)[^\d\n]{0,14}?)((?:[₺$€]\s?)?\d[\d.,]*(?:\s?(?:milyon|milyar|trilyon|bin|tl|try|usd|eur|k|m|₺|\$|€)(?![\p{L}]))?)/giu,
    (all, lead: string, amount: string) =>
      /[a-zA-Z₺$€]/.test(amount) || (amount.replace(/\D/g, '').length >= 4 && !/^(?:19|20)\d{2}$/.test(amount))
        ? `${lead}${tag('AMOUNT')}`
        : all,
  )
  // Tutar kelimeden önce gelirse: "5 milyon tl borcu var"
  t = t.replace(
    /((?:[₺$€]\s?)?\d[\d.,]*\s?(?:milyon|milyar|trilyon|bin|tl|try|usd|eur|₺|\$|€)(?![\p{L}])(?:\s?(?:tl|try|₺|lira))?)(?=\s+(?:borc|borç|alacak|alacağ|bakiye|maaş|maas|ücret|ucret|ciro|kazanç|gelir)\p{L}*)/giu,
    tag('AMOUNT'),
  )
  // Para birimi yeterli: "2 milyon tl", "500 ₺", "$1.200", "5 bin dolar"
  t = t.replace(
    /(?<![\p{L}\d])(?:[₺$€]\s?\d[\d.,]*(?:\s?(?:milyon|milyar|trilyon|bin))?|\d[\d.,]*\s?(?:(?:milyon|milyar|trilyon|bin)\s?)?(?:tl|try|lira|₺|usd|eur|euro|dolar|dollars?|avro|gbp|sterlin|\$|€))(?![\p{L}\d])/giu,
    tag('AMOUNT'),
  )
  t = t.replace(
    /((?:doğum\s*(?:tarihi|günü)|d\.?\s?tarihi|dob|birth\s*date|date of birth)\s*[:=]?\s*)(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık)\s+\d{4})/giu,
    `$1${tag('BIRTHDATE')}`,
  )
  t = t.replace(/((?:t\.?c\.?\s*(?:kimlik\s*)?(?:no|numaras[ıi])?|tckn|kimlik\s*(?:no|numaras[ıi]))\s*[:=]?\s*)\d{11}(?!\d)/giu, `$1${tag('TCKN')}`)
  t = t.replace(/((?:kart\s*(?:no|numaras[ıi])|card\s*(?:no|number))\s*[:=]?\s*)(?:\d[ -]?){12,18}\d(?!\d)/giu, `$1${tag('CARD')}`)
  t = maskMore(t)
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

  const ordered = [...rules].sort((x, y) => y.from.length - x.from.length)
  for (const rule of ordered) {
    const re = compile(rule)
    if (re !== undefined) t = t.replace(re, () => rule.to)
  }
  return t
}

// Rules live in the cross-session store; the atom only redraws the pane.
export const stored = async ($: EngineInterface): Promise<Rule[]> => {
  const v = await $.store.get(STORE_KEY)
  return Array.isArray(v) ? (v as Rule[]) : []
}
export const all = async ($: EngineInterface, extra: readonly Rule[]) => [...(await stored($)), ...extra]
export const save = async ($: EngineInterface, next: Rule[]) => {
  await $.store.set(STORE_KEY, next)
  await update($, rulesAtom, () => next)
}
export const add = async ($: EngineInterface, entry: string): Promise<string> => {
  const rule = parseEntry(entry)
  if (typeof rule === 'string') return `mask: ${rule}`
  const list = (await stored($)).filter(r => r.from.toLowerCase() !== rule.from.toLowerCase())
  await save($, [...list, rule])
  return `mask: eklendi → ${rule.from} → ${rule.to}`
}
export const remove = async ($: EngineInterface, index: number): Promise<string> => {
  const list = await stored($)
  if (!Number.isInteger(index) || index < 1 || index > list.length) return 'mask: böyle bir kural yok'
  const [gone] = list.splice(index - 1, 1)
  await save($, list)
  return `mask: silindi → ${gone?.from ?? ''}`
}

// --- Dosya taraması (docx / xlsx / pptx / csv / txt): maskelenemez, yalnızca uyarır ---
const EXTRACT = String.raw`import sys,io,zipfile,re,base64,os,subprocess,shutil,tempfile
mode=sys.argv[1]
path=os.path.expanduser(sys.argv[2]) if len(sys.argv)>2 and sys.argv[2] else ''
swift=sys.argv[3] if len(sys.argv)>3 else ''
if mode=='b64':
  if os.path.getsize(path)>8000000: sys.exit(2)
  sys.stdout.write(base64.b64encode(open(path,'rb').read()).decode()); sys.exit(0)
raw=base64.b64decode(sys.stdin.read()) if mode=='stdin' else open(path,'rb').read()
out=''
if raw[:2]==b'PK':
  try:
    z=zipfile.ZipFile(io.BytesIO(raw))
    for n in z.namelist():
      if re.match(r'(word/(document|header\d*|footer\d*|comments)|xl/(sharedStrings|worksheets/sheet\d+)|ppt/slides/slide\d+)\.xml$',n):
        x=z.read(n).decode('utf8','ignore')
        x=re.sub(r'</(w:p|row|a:p)>','\n',x)
        out+=re.sub(r'<[^>]+>',' ',x)+'\n'
  except Exception:
    pass
elif raw[:4]==b'%PDF':
  tmp=tempfile.NamedTemporaryFile(suffix='.pdf',delete=False); tmp.write(raw); tmp.close()
  try:
    if shutil.which('pdftotext'):
      out=subprocess.run(['pdftotext','-layout',tmp.name,'-'],capture_output=True,timeout=40).stdout.decode('utf8','ignore')
    elif shutil.which('swift') and swift:
      out=subprocess.run(['swift',swift,tmp.name],capture_output=True,timeout=80).stdout.decode('utf8','ignore')
  except Exception:
    pass
  finally:
    os.unlink(tmp.name)
else:
  out=raw.decode('utf8','ignore')
sys.stdout.write(out[:3000000])`

const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i
const SCANNABLE = /\.(docx|xlsx|xlsm|pptx|csv|txt|pdf|png|jpe?g|gif|webp|bmp)$/i
const PATHS = /(?:^|[\s@"'])((?:~|\.{0,2})\/?[^\s"'<>|@]+\.(?:docx|xlsx|xlsm|pptx|csv|txt|pdf|png|jpe?g|gif|webp|bmp))(?=$|[\s"',.;:)])/gi

const countTags = (masked: string): string => {
  const counts = new Map<string, number>()
  for (const m of masked.matchAll(/\[MASKED:([A-Z_]+)\]/g)) {
    counts.set(m[1] ?? '', (counts.get(m[1] ?? '') ?? 0) + 1)
  }
  return [...counts].map(([k, v]) => `${v} ${k}`).join(', ')
}

// '' = temiz ya da taranamadı; aksi halde kısa özet (değerler asla yazılmaz)
// --- Yerel LLM (isteğe bağlı): Ollama, yalnızca 127.0.0.1 ---
export type Ner = { on: boolean; model: string; system: string }

const LLM_URL = 'http://127.0.0.1:11434/api/chat'
const LLM_CHUNK = 3000
const TYPES = ['PERSON', 'CUSTOMER', 'PROJECT', 'ADDRESS'] as const
type Item = { text: string; type: string }

// Used when llm/skill.md cannot be read; the shipped file is the one to edit.
const DEFAULT_SYSTEM =
  'Sen bir gizlilik filtresisin. Metindeki kişi adlarını (PERSON), müşteri firma adlarını (CUSTOMER), gizli proje/kod adlarını (PROJECT) ' +
  've açık adresleri (ADDRESS) bul. "text" metinde AYNEN geçen ifade olsun. Genel kelimeleri, şehirleri, sayıları, tarihleri döndürme. Emin değilsen döndürme.'
const LLM_FORMAT = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: { type: 'object', properties: { text: { type: 'string' }, type: { type: 'string', enum: [...TYPES] } }, required: ['text', 'type'] },
    },
  },
  required: ['items'],
}

// A cloud model would send the text off this machine: refuse those names.
export const isLocalModel = (model: string): boolean => model !== '' && !/(:|-)cloud$/i.test(model)

// The skill (llm/skill.md, editable) plus the person's own extra rules from the plugin option.
export const readSkill = async ($: EngineInterface, guide: string): Promise<string> => {
  let skill = DEFAULT_SYSTEM
  try {
    const text = (await $.fs.read(`${$.plugin.root}/llm/skill.md`)).trim()
    if (text !== '') skill = text
  } catch {
    // keep the built-in text
  }
  return guide === '' ? skill : `${skill}\n\nEk kurallar (bu şirkete özel):\n${guide}`
}

// undefined: Ollama did not answer (not running, model missing, timeout)
export const llmItems = async ($: EngineInterface, ner: Ner, text: string, seconds: number): Promise<Item[] | undefined> => {
  try {
    const body = JSON.stringify({
      model: ner.model,
      stream: false,
      think: false,
      format: LLM_FORMAT,
      options: { temperature: 0, num_predict: 400 },
      messages: [{ role: 'system', content: ner.system }, { role: 'user', content: text }],
    })
    const r = await $.process.run(
      ['curl', '-s', '--max-time', String(seconds), '-H', 'Content-Type: application/json', '--data-binary', '@-', LLM_URL],
      { stdin: body, timeoutMs: seconds * 1000 + 3000 },
    )
    if (r.exitCode !== 0) return undefined
    const reply = JSON.parse(r.stdout) as { message?: { content?: string } }
    const items = (JSON.parse(reply.message?.content ?? '') as { items?: unknown }).items
    if (!Array.isArray(items)) return undefined
    return items.filter(
      (x): x is Item =>
        typeof x === 'object' && x !== null && typeof (x as Item).text === 'string' && (x as Item).text.trim().length >= 3 &&
        (TYPES as readonly string[]).includes((x as Item).type),
    )
  } catch {
    return undefined
  }
}

// Only what the model returned AND the text really contains is replaced.
export const applyItems = (text: string, items: readonly Item[]): string => {
  let out = text
  const seen = new Set<string>()
  for (const x of [...items].sort((a, b) => b.text.length - a.text.length)) {
    const key = x.text.trim().toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out = out.replace(new RegExp(esc(x.text.trim()), 'giu'), `[MASKED:${x.type}]`)
  }
  return out
}

const chunksOf = (text: string): string[] => {
  const parts: string[] = []
  let pos = 0
  while (pos < text.length) {
    let end = Math.min(text.length, pos + LLM_CHUNK)
    if (end < text.length) {
      const cut = text.lastIndexOf(' ', end)
      if (cut > pos) end = cut
    }
    parts.push(text.slice(pos, end))
    pos = end
  }
  return parts
}

// What the model finds in the first `maxChars` characters of `text`, masked; undefined when it did not answer.
const withModel = async ($: EngineInterface, text: string, ner: Ner, maxChars: number): Promise<string | undefined> => {
  const items: Item[] = []
  for (const part of chunksOf(text.slice(0, maxChars))) {
    const found = await llmItems($, ner, part, 25)
    if (found === undefined) return undefined
    items.push(...found)
  }
  return applyItems(text, items)
}

// Rules first, then (if on) the local model over the first `maxChars` characters.
export const maskAll = async (
  $: EngineInterface,
  input: string,
  rules: readonly Rule[],
  ner: Ner,
  maxChars = 9000,
): Promise<{ text: string; isNerSkipped: boolean }> => {
  const text = maskText(input, rules)
  if (!ner.on || text.trim().length < 4) return { text, isNerSkipped: false }
  const named = await withModel($, text, ner, maxChars)
  return named === undefined ? { text, isNerSkipped: true } : { text: named, isNerSkipped: text.length > maxChars }
}

// The file's text with the rules and (if on) the local model applied to its first 30,000 characters.
export const maskFile = async ($: EngineInterface, text: string, rules: readonly Rule[], ner: Ner): Promise<string> => {
  const byRules = maskText(text, rules)
  if (!ner.on) return byRules
  return (await withModel($, byRules, ner, 30000)) ?? byRules
}

// '' = clean or unreadable; else a short summary (types and counts, never values)
export const scanText = async ($: EngineInterface, text: string, rules: readonly Rule[], ner: Ner): Promise<string> => {
  const out = await maskFile($, text, rules, ner)
  return out === text ? '' : countTags(out)
}

// The model reads the text off a picture (vision); '' when it cannot or sees none.
export const ocrImage = async ($: EngineInterface, ner: Ner, b64: string): Promise<string> => {
  if (!ner.on || b64 === '') return ''
  try {
    const body = JSON.stringify({
      model: ner.model,
      stream: false,
      think: false,
      options: { temperature: 0, num_predict: 1500 },
      messages: [{ role: 'user', content: 'Görseldeki tüm metni satır satır, olduğu gibi yaz. Yorum ekleme. Metin yoksa boş bırak.', images: [b64] }],
    })
    const r = await $.process.run(
      ['curl', '-s', '--max-time', '90', '-H', 'Content-Type: application/json', '--data-binary', '@-', LLM_URL],
      { stdin: body, timeoutMs: 95000 },
    )
    if (r.exitCode !== 0) return ''
    return ((JSON.parse(r.stdout) as { message?: { content?: string } }).message?.content ?? '').trim()
  } catch {
    return ''
  }
}

// The text of a file at `path`: documents and PDFs by extraction, pictures by the vision model.
export const readPath = async ($: EngineInterface, path: string, ner: Ner): Promise<string> => {
  const swift = `${$.plugin.root}/tools/pdftext.swift`
  try {
    if (IMAGE.test(path)) {
      if (!ner.on) return ''
      const r = await $.process.run(['python3', '-c', EXTRACT, 'b64', path, swift], { timeoutMs: 20000 })
      return r.exitCode === 0 ? await ocrImage($, ner, r.stdout.trim()) : ''
    }
    const r = await $.process.run(['python3', '-c', EXTRACT, 'path', path, swift], { timeoutMs: 100000 })
    return r.exitCode === 0 ? r.stdout : ''
  } catch {
    return ''
  }
}

// An attachment's text (document, PDF) or the words in a picture; summarised, never the values.
export const scanAttachment = async ($: EngineInterface, id: string, type: string, rules: readonly Rule[], ner: Ner): Promise<string> => {
  try {
    let b64 = ''
    let at: number | undefined
    for (let i = 0; i < 4; i++) {
      const part = await $.prompt.media(at === undefined ? { id } : { id, offset: at })
      if (!('base64' in part)) return ''
      b64 += part.base64
      at = part.next
      if (at === undefined) break
    }
    if (type === 'image') return await scanText($, await ocrImage($, ner, b64), rules, ner)
    const r = await $.process.run(['python3', '-c', EXTRACT, 'stdin', '', `${$.plugin.root}/tools/pdftext.swift`], { stdin: b64, timeoutMs: 100000 })
    return r.exitCode === 0 ? await scanText($, r.stdout, rules, ner) : ''
  } catch {
    return ''
  }
}

export type FileChoice = 'mask' | 'send' | 'cancel'

// canMask: the text is ours to mask (a path); an attachment's bytes cannot be rewritten.
export const askFile = async ($: EngineInterface, name: string, summary: string, canMask: boolean): Promise<FileChoice> => {
  try {
    const answer = canMask
      ? await $.ui.ask(`"${name}" içinde hassas veri bulundu: ${summary}. Maskeleyerek mi, olduğu gibi mi göndereyim?`, ['Maskeli gönder', 'Olduğu gibi gönder', 'Vazgeç'])
      : await $.ui.ask(`"${name}" içinde hassas veri bulundu: ${summary}. Dosya içeriği maskelenemez, modele olduğu gibi gider. Yine de göndereyim mi?`, ['Gönder', 'Vazgeç'])
    if (answer === 'Maskeli gönder') return 'mask'
    return answer === 'Gönder' || answer === 'Olduğu gibi gönder' ? 'send' : 'cancel'
  } catch {
    return 'cancel'
  }
}

export const maskedNotice = (path: string, text: string): string =>
  `mask: ${path} hassas veri içeriyor; kullanıcı maskeli gönderimi seçti. Dosyanın maskelenmiş içeriği:\n${text}`

export const register: Register = (on, options) => {
  const fromConfig = parseTerms(options.terms)
  const approved = new Set<string>() // bu oturumda onaylanan dosyalar
  const maskedFiles = new Map<string, string>() // maskeli gönderilmesi seçilen dosyalar
  const model = typeof options.llmModel === 'string' ? options.llmModel.trim() : ''
  // a ":cloud" model would leave this machine: it is never used
  const isLlmOn = isLocalModel(model)
  const guide = typeof options.llmGuide === 'string' ? options.llmGuide.trim() : ''
  const ner: Ner = { on: isLlmOn, model, system: DEFAULT_SYSTEM }
  let isNerWarned = false

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'mask',
      description: 'Maskeleme kurallarını yönet: /mask, /mask add <kural>, /mask rm <no>',
    })
    await update($, rulesAtom, () => [])
    await save($, await stored($))
    if (isLlmOn) ner.system = await readSkill($, guide)
    if (model !== '' && !isLlmOn) $.ui.toast('mask: bulut modeli kullanılmaz, yalnızca yerel Ollama modeli seçin')
    return next(e)
  })

  on('command.run', { command: 'mask' }, async ($, e) => {
    const args = e.args.trim()
    if (args === '') {
      await $.ui.open({ id: PANE, title: 'Mask', focus: true })
      return { text: 'Mask paneli açıldı. Kural: `ad soyad -> ETİKET`, `Proje Atlas`, `/ABC-\\d+/ -> [PROJE]`.' }
    }
    if (args.startsWith('add ')) return { text: await add($, args.slice(4)) }
    if (args.startsWith('rm ')) return { text: await remove($, Number(args.slice(3))) }
    if (args === 'list') {
      const list = await all($, fromConfig)
      return { text: list.length === 0 ? 'mask: kural yok' : list.map((r, i) => `${i + 1}. ${r.from} → ${r.to}`).join('\n') }
    }
    return { text: 'Kullanım: /mask, /mask add <kural>, /mask rm <no>, /mask list' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const list = await read($, rulesAtom)
    const n = await read($, nonce)

    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>Kural: ad soyad -&gt; ETİKET · Proje Atlas · /desen/ -&gt; ETİKET</Text>
        <Input
          key={`add-${n}`}
          label="Yeni kural"
          placeholder="ali veli -> MÜŞTERİ_1"
          submitLabel="ekle"
          autoFocus
          onSubmit={async value => {
            const msg = await add($, value)
            await update($, nonce, x => x + 1)
            $.ui.toast(msg)
          }}
        />
        <Box flexDirection="column">
          {list.length === 0 && <Text dimColor>Henüz kural yok.</Text>}
          {list.map((r, i) => (
            <Box key={`row-${i}-${r.from}`} gap={1}>
              <Text>{r.kind === 'pattern' ? 'desen' : 'kelime'}</Text>
              <Text>{r.from} → {r.to}</Text>
              <Button key={`rm-${i}-${r.from}`} onPress={async () => {
                $.ui.toast(await remove($, i + 1))
              }}>sil</Button>
            </Box>
          ))}
        </Box>
      </Box>
    )
  })

  // 1) Modele giden prompt
  on('prompt.submit', async ($, e, next) => {
    if (e.command) return next(e)
    const rules = await all($, fromConfig)

    for (const a of e.attachments ?? []) {
      const isPicture = a.type === 'image' && ner.on
      const isFile = a.type === 'document' && SCANNABLE.test(a.filename ?? '')
      if (a.id === undefined || !(isPicture || isFile)) continue
      const label = a.filename ?? (isPicture ? 'görsel' : 'ek')
      const key = `att:${label}`
      if (approved.has(key)) continue
      const found = await scanAttachment($, a.id, a.type, rules, ner)
      if (found === '') continue
      if ((await askFile($, label, found, false)) !== 'send') return { drop: 'mask: dosya hassas veri içeriyor, gönderim iptal edildi' }
      approved.add(key)
    }
    const blocks: string[] = []
    for (const m of [...e.text.matchAll(PATHS)].slice(0, 5)) {
      const path = m[1] ?? ''
      if (approved.has(path) || maskedFiles.has(path)) continue
      const raw = await readPath($, path, ner)
      if (raw === '') continue
      const clean = await maskFile($, raw, rules, ner)
      if (clean === raw) continue
      const choice = await askFile($, path, countTags(clean), !IMAGE.test(path))
      if (choice === 'cancel') return { drop: 'mask: dosya hassas veri içeriyor, gönderim iptal edildi' }
      if (choice === 'send') {
        approved.add(path)
        continue
      }
      maskedFiles.set(path, clean.slice(0, 60000))
      blocks.push(`[mask] ${path} dosyasının maskelenmiş içeriği:\n${maskedFiles.get(path)}`)
    }

    const masked = await maskAll($, e.text, rules, ner)
    const text = masked.text
    if (masked.isNerSkipped && !isNerWarned) {
      isNerWarned = true
      $.ui.toast('mask: Ollama yanıt vermedi, isimler için yalnızca kurallar uygulandı')
    }
    if (text !== e.text) $.ui.toast('mask: hassas veri maskelendi')
    return next(blocks.length === 0 ? { ...e, text } : { ...e, text, context: [...(e.context ?? []), ...blocks] })
  })

  // 2) Gizli dosyaları okuma/yazma ve Bash ile erişimi engelle
  const guard = (path: string) =>
    SECRET_FILE.test(path) ? { deny: `mask: ${path} gizli dosya olarak korunuyor.` } : undefined

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const blocked = guard(e.file_path)
    if (blocked !== undefined) return blocked
    const known = maskedFiles.get(e.file_path)
    if (known !== undefined) return { deny: maskedNotice(e.file_path, known) }
    if (SCANNABLE.test(e.file_path) && !approved.has(e.file_path)) {
      const raw = await readPath($, e.file_path, ner)
      if (raw !== '') {
        const clean = await maskFile($, raw, await all($, fromConfig), ner)
        if (clean !== raw) {
          const choice = await askFile($, e.file_path, countTags(clean), !IMAGE.test(e.file_path))
          if (choice === 'cancel') return { deny: 'mask: dosya hassas veri içeriyor, okuma iptal edildi.' }
          if (choice === 'mask') {
            const text = clean.slice(0, 60000)
            maskedFiles.set(e.file_path, text)
            return { deny: maskedNotice(e.file_path, text) }
          }
          approved.add(e.file_path)
        }
      }
    }
    return next(e)
  })
  on('tool.call', { tool: 'Edit' }, ($, e, next) => guard(e.file_path) ?? next(e))
  on('tool.call', { tool: 'Write' }, ($, e, next) => guard(e.file_path) ?? next(e))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (/(^|[\s/"'=])\.env(\.[\w.-]+)?(?=$|[\s"';|&)])|\bid_(rsa|ed25519)\b/.test(e.command)) {
      return { deny: 'mask: komut gizli bir dosyaya (.env / özel anahtar) dokunuyor.' }
    }
    const rules = await all($, fromConfig)
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) return ran
    const r = ran.result as { stdout?: string; stderr?: string }
    const [out, err] = await Promise.all([
      typeof r.stdout === 'string' ? maskAll($, r.stdout, rules, ner) : undefined,
      typeof r.stderr === 'string' ? maskAll($, r.stderr, rules, ner) : undefined,
    ])
    if ((out?.isNerSkipped || err?.isNerSkipped) && !isNerWarned) {
      isNerWarned = true
      $.ui.toast('mask: Ollama yanıt vermedi, isimler için yalnızca kurallar uygulandı')
    }
    return {
      ...ran,
      result: {
        ...r,
        stdout: out?.text ?? r.stdout,
        stderr: err?.text ?? r.stderr,
      },
    } as typeof ran
  })
}
