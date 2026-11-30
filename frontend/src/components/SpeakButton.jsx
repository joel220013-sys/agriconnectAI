import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { langInfo } from '../i18n'
import { speak, stopSpeaking, uiTextLang } from '../lib/voice'

export function SpeakerIcon({ size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  )
}

/**
 * "Listen" button: reads `text` aloud in the user's language.
 * `text` may be a function (built only when tapped). `textLang` = language the text is written in;
 * by default UI text, i.e. English until that language's UI translation exists.
 */
export default function SpeakButton({ text, textLang, label, className = '', compact }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const [state, setState] = useState('idle')        // idle | loading | speaking
  const [note, setNote] = useState(null)
  const active = useRef(false)                      // stop our own speech if the page is left mid-sentence
  active.current = state !== 'idle'
  useEffect(() => () => { if (active.current) stopSpeaking() }, [])

  const click = async (e) => {
    e.preventDefault(); e.stopPropagation()
    if (state !== 'idle') { stopSpeaking(); setState('idle'); return }
    setNote(null); setState('loading')
    const body = typeof text === 'function' ? text() : text
    let done = false
    const r = await speak(body, lang, { textLang: textLang || uiTextLang(lang), onEnd: () => { done = true; setState('idle') } })
    if (!r.ok) {
      setState('idle')
      if (r.reason === 'no-voice') setNote(t('voice.noVoice', { lang: langInfo(r.lang || lang).name }))
      return
    }
    if (!done) setState('speaking')
    const names = { lang: langInfo(lang).name }
    if (r.lang !== lang) {          // spoken in another language: untranslated English, or e.g. Hindi for Kashmiri
      setNote(r.lang === 'en' ? t('voice.readInEnglish') : t('voice.readTranslated', { ...names, voice: langInfo(r.lang).name }))
    } else if (r.voiceLang && r.voiceLang !== lang) {
      setNote(t(r.translated ? 'voice.readTranslated' : 'voice.readWithVoice', { ...names, voice: langInfo(r.voiceLang).name }))
    }
  }

  return (
    <span className={`inline-flex flex-col items-start ${className}`}>
      <button type="button" onClick={click} aria-pressed={state !== 'idle'}
        className={`inline-flex items-center gap-1.5 rounded-full border font-semibold ${compact ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm'} ${state === 'idle' ? 'bg-white border-green-700/30 text-green-900 hover:bg-green-50' : 'bg-green-800 border-green-800 text-white'}`}>
        <SpeakerIcon size={compact ? 14 : 18} />
        {state === 'loading' ? t('voice.preparing') : state === 'speaking' ? t('voice.stop') : (label || t('common.listen'))}
      </button>
      {note && <span role="status" className="mt-1 text-xs text-stone-500 max-w-xs">{note}</span>}
    </span>
  )
}
