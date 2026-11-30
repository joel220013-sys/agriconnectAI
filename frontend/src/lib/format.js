import i18n from '../i18n'

const locale = () => (i18n.language === 'en' ? 'en-IN' : `${i18n.language}-IN`)

export function rupees(n, digits = 0) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—'
  try {
    return new Intl.NumberFormat(locale(), { style: 'currency', currency: 'INR', maximumFractionDigits: digits }).format(n)
  } catch {
    return '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: digits })
  }
}

export function num(n, digits = 0) {
  if (n === null || n === undefined) return '—'
  try { return new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(n) } catch { return String(n) }
}

export function dateTime(d) {
  if (!d) return '—'
  try { return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(d)) } catch { return new Date(d).toLocaleString() }
}

export function date(d) {
  if (!d) return '—'
  try { return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(new Date(d)) } catch { return new Date(d).toLocaleDateString() }
}

export function timeAgo(d) {
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })
  if (s < 60) return rtf.format(-s, 'second')
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
  return rtf.format(-Math.round(s / 86400), 'day')
}

export const CROP_EMOJI = {
  rice: '🌾', wheat: '🌾', maize: '🌽', ragi: '🌾', jowar: '🌾', tomato: '🍅', onion: '🧅', potato: '🥔',
  green_chilli: '🌶️', cabbage: '🥬', dry_chilli: '🌶️', turmeric: '🟡', pepper: '⚫', cotton: '☁️',
  sugarcane: '🎋', arecanut: '🌰', coconut: '🥥', coffee: '☕', groundnut: '🥜', soybean: '🫘',
  sunflower: '🌻', tur: '🫘', moong: '🫛', banana: '🍌', mango: '🥭',
}

export const cropEmoji = (id) => CROP_EMOJI[id] || '🌱'
