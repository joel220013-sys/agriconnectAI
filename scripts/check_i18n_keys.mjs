// Verifies every t('key') used in the frontend exists in en.json (and reports locale coverage).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
const root = new URL('../frontend/src/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
const en = JSON.parse(readFileSync(join(root, 'i18n/locales/en.json'), 'utf8'))
const has = (k) => k.split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), en) !== undefined
const files = []
const walk = (d) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.jsx?$/.test(f) && files.push(p) })
walk(root)
const missing = new Set()
for (const f of files) {
  const src = readFileSync(f, 'utf8')
  for (const m of src.matchAll(/\bt\(\s*['"]([\w.]+)['"]/g)) if (!has(m[1])) missing.add(`${m[1]}  (${f.split(/[\/]src[\/]/)[1]})`)
}
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, p + k + '.') : [p + k]))
const keys = flat(en)
console.log(`en.json keys: ${keys.length}; files scanned: ${files.length}`)
for (const f of readdirSync(join(root, 'i18n/locales'))) {
  const loc = JSON.parse(readFileSync(join(root, 'i18n/locales', f), 'utf8'))
  const lk = new Set(flat(loc))
  console.log(`  ${f}: ${keys.filter((k) => lk.has(k)).length}/${keys.length}`)
}
console.log(missing.size ? `MISSING (${missing.size}):\n  ` + [...missing].join('\n  ') : 'no missing static keys')
