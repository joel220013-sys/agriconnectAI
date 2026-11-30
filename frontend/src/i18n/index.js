import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'

// 22 languages of the Eighth Schedule + English. `speech` = BCP-47 tag for browser voice.
export const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', speech: 'en-IN' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', speech: 'hi-IN' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ', speech: 'kn-IN' },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்', speech: 'ta-IN' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు', speech: 'te-IN' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം', speech: 'ml-IN' },
  { code: 'mr', name: 'Marathi', native: 'मराठी', speech: 'mr-IN' },
  { code: 'gu', name: 'Gujarati', native: 'ગુજરાતી', speech: 'gu-IN' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', speech: 'pa-IN' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা', speech: 'bn-IN' },
  { code: 'or', name: 'Odia', native: 'ଓଡ଼ିଆ', speech: 'or-IN' },
  { code: 'as', name: 'Assamese', native: 'অসমীয়া', speech: 'as-IN' },
  { code: 'ur', name: 'Urdu', native: 'اردو', speech: 'ur-IN', rtl: true },
  { code: 'ks', name: 'Kashmiri', native: 'کٲشُر', speech: 'ks-IN', rtl: true },
  { code: 'sd', name: 'Sindhi', native: 'سنڌي', speech: 'sd-IN', rtl: true },
  { code: 'ne', name: 'Nepali', native: 'नेपाली', speech: 'ne-NP' },
  { code: 'gom', name: 'Konkani', native: 'कोंकणी', speech: 'kok-IN' },
  { code: 'mai', name: 'Maithili', native: 'मैथिली', speech: 'mai-IN' },
  { code: 'doi', name: 'Dogri', native: 'डोगरी', speech: 'doi-IN' },
  { code: 'brx', name: 'Bodo', native: 'बड़ो', speech: 'brx-IN' },
  { code: 'sat', name: 'Santali', native: 'ᱥᱟᱱᱛᱟᱲᱤ', speech: 'sat-IN' },
  { code: 'mni', name: 'Manipuri', native: 'ꯃꯤꯇꯩꯂꯣꯟ', speech: 'mni-IN' },
  { code: 'sa', name: 'Sanskrit', native: 'संस्कृतम्', speech: 'sa-IN' },
]

export const langInfo = (code) => LANGUAGES.find((l) => l.code === code) || LANGUAGES[0]

// every other locale file is loaded on demand (code-split)
const loaders = import.meta.glob(['./locales/*.json', '!./locales/en.json'], { import: 'default' })

/** true when the UI text for this language is fully translated */
export const hasUiTranslation = (code) => code === 'en' || Boolean(loaders[`./locales/${code}.json`])

// Until a language has its own screen translation, show the closest translated language a speaker
// is likely to read (same script and/or widely understood), not English. The language picker says so.
export const UI_FALLBACK = { ks: 'ur', sd: 'ur', mai: 'hi', doi: 'hi', brx: 'hi', sat: 'hi', gom: 'mr', mni: 'bn' }

/** The language the screens are actually shown in for `code`. */
export const uiLanguage = (code) =>
  hasUiTranslation(code) ? code : (UI_FALLBACK[code] && hasUiTranslation(UI_FALLBACK[code]) ? UI_FALLBACK[code] : 'en')

async function ensureBundle(code) {
  if (code === 'en' || i18n.hasResourceBundle(code, 'translation')) return
  const load = loaders[`./locales/${code}.json`]
  if (load) i18n.addResourceBundle(code, 'translation', await load(), true, true)
}

export async function setLanguage(code) {
  await ensureBundle(code)
  if (UI_FALLBACK[code]) await ensureBundle(UI_FALLBACK[code])
  await i18n.changeLanguage(code)
  localStorage.setItem('lang', code)
  document.documentElement.lang = code
  document.documentElement.dir = langInfo(code).rtl ? 'rtl' : 'ltr'
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: { ...Object.fromEntries(Object.entries(UI_FALLBACK).map(([k, v]) => [k, [v, 'en']])), default: ['en'] },
  interpolation: { escapeValue: false },
})

setLanguage(localStorage.getItem('lang') || 'en')

export default i18n
