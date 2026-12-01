import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { langInfo } from '../i18n'
import { autoReadEnabled, setAutoRead, speak, stopSpeaking } from '../lib/voice'
import { useVoiceInput } from '../lib/useVoiceInput'
import { useAuth } from '../context/AuthContext'
import SpeakButton from './SpeakButton'
import AnalysisCard, { ListingLinks } from './AnalysisCard'
import PhotoButton, { photoForm } from './PhotoButton'
import { ErrorBox } from './ui'

export function MicIcon({ size = 22 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" />
    </svg>
  )
}

/**
 * Voice-first helper for farmers who find reading and typing hard: one big button on every page.
 * Tap -> speak in your language -> Krishi Mitra answers aloud and can open the right screen.
 */
export default function VoiceFab() {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const nav = useNavigate()
  const { pathname } = useLocation()
  const { profile } = useAuth()
  const [open, setOpen] = useState(false)
  const [conv, setConv] = useState(null)
  const [turn, setTurn] = useState(null)          // latest { q, a, aLang, actions }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [autoRead, setAuto] = useState(autoReadEnabled())
  const panel = useRef(null)

  const run = async (q, request) => {
    setBusy(true); setError(null); setTurn({ q })
    try {
      const r = await request()
      setConv(r.conversation_id)
      const aLang = r.reply_language || lang
      setTurn({ q, a: r.reply, aLang, actions: r.actions || [], analysis: r.analysis })
      speak(r.reply, aLang, { textLang: aLang })      // in the language the user spoke
    } catch (e) { setError(e) } finally { setBusy(false) }
  }
  const ask = (q) => run(q, () => api('/agent/chat', {
    method: 'POST', body: { message: q, conversation_id: conv, language: lang, voice: true }, timeout: 90000 }))
  const askPhoto = (file) => run(t('assistant.photoAlt'), async () => api('/agent/ask', {
    method: 'POST', form: await photoForm(file, { language: lang, conversation: conv }), timeout: 90000 }))
  const mic = useVoiceInput(lang, { onFinal: ask })
  const close = () => { mic.stop(); stopSpeaking(); setOpen(false) }

  useEffect(() => { if (open) panel.current?.focus() }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const openAndListen = () => { setOpen(true); setTurn(null); setError(null); mic.start() }
  // the header "Speak" button (laptops) opens this same panel
  const openRef = useRef(openAndListen)
  openRef.current = openAndListen
  useEffect(() => {
    const h = () => openRef.current()
    window.addEventListener('agri:voice', h)
    return () => window.removeEventListener('agri:voice', h)
  }, [])

  if (pathname.startsWith('/assistant') || !profile) return null

  const starters = profile.role === 'buyer' ? ['a4', 'a3', 'q5'] : ['a1', 'a2', 'a3']
  const status = mic.listening ? t('voice.listening') : (mic.working || busy) ? t('voice.thinking') : t('voice.tapToSpeak')

  return (
    <>
      {!open && (
        <button onClick={openAndListen} aria-label={t('voice.fabLabel')}
          className="lg:hidden fixed end-4 bottom-24 z-40 inline-flex items-center gap-2 rounded-full bg-amber-400 text-stone-900 font-bold ps-4 pe-5 h-14 shadow-lg shadow-stone-900/15 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-800">
          <MicIcon /> {t('voice.fab')}
        </button>
      )}

      {open && createPortal(
        <div className="fixed inset-0 z-50 bg-black/30 grid place-items-end sm:place-items-center sm:p-4" onClick={close}>
          <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t('voice.title')} onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[90vh] overflow-auto outline-none">
            <div className="flex items-center justify-between px-5 pt-4">
              <div>
                <div className="font-heading font-bold text-stone-900">{t('voice.title')}</div>
                <div className="text-xs text-stone-500">{langInfo(lang).native} · {langInfo(lang).name}</div>
              </div>
              <button onClick={close} className="w-10 h-10 rounded-full hover:bg-stone-100 text-2xl leading-none" aria-label={t('common.close')}>×</button>
            </div>

            <div className="px-5 pt-5 pb-4 flex flex-col items-center text-center">
              <button onClick={mic.toggle} disabled={mic.working || busy} aria-pressed={mic.listening}
                aria-label={mic.listening ? t('voice.stop') : t('voice.fabLabel')}
                className={`w-28 h-28 rounded-full grid place-items-center text-white shadow-lg transition ${mic.listening ? 'bg-red-600 animate-pulse' : (mic.working || busy) ? 'bg-stone-400' : 'bg-green-800 hover:bg-green-900'}`}>
                <MicIcon size={48} />
              </button>
              <p className="mt-3 font-semibold text-stone-900" aria-live="polite">{status}</p>
              <div className="mt-3 inline-flex items-center gap-2 text-sm text-stone-600">
                <PhotoButton onPhoto={askPhoto} disabled={busy || mic.listening || mic.working} className="w-12 h-12" />
                {t('assistant.photo')}
              </div>
              {(mic.interim || turn?.q) && <p className="mt-1 text-stone-600">“{mic.listening ? mic.interim : turn?.q || mic.interim}”</p>}
            </div>

            {turn?.a && (
              <div className="mx-5 mb-4 rounded-2xl bg-green-50 border border-green-200 p-4" aria-live="polite">
                <p className="text-stone-900 whitespace-pre-wrap">{turn.a}</p>
                <AnalysisCard a={turn.analysis} />
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <SpeakButton text={turn.a} textLang={turn.aLang} compact />
                  <ListingLinks actions={turn.actions} onOpen={close} />
                  {turn.actions.filter((a) => a.type === 'open_listing_form').map((a, i) => (
                    <button key={i} onClick={() => { close(); nav('/sell', { state: { prefill: a.prefill } }) }}
                      className="rounded-full bg-green-800 text-white text-sm font-semibold px-4 py-2 hover:bg-green-900">{t('voice.openForm')}</button>
                  ))}
                </div>
              </div>
            )}

            {!turn && !mic.listening && !busy && (
              <div className="px-5 pb-4">
                <p className="text-xs text-stone-500 mb-2">{t('voice.tryAsking')}</p>
                <div className="flex flex-wrap gap-2">
                  {starters.map((k) => (
                    <button key={k} onClick={() => ask(t(`assistant.${k}`))} className="px-3 py-2 rounded-full bg-stone-50 border border-stone-200 text-sm text-stone-800 hover:bg-green-50">{t(`assistant.${k}`)}</button>
                  ))}
                </div>
              </div>
            )}

            <div className="px-5"><ErrorBox error={mic.error || error} /></div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 px-5 py-3 mt-2 text-sm">
              <label className="inline-flex items-center gap-2 text-stone-700">
                <input type="checkbox" className="w-4 h-4 accent-green-800" checked={autoRead} onChange={(e) => { setAuto(e.target.checked); setAutoRead(e.target.checked) }} />
                {t('voice.autoRead')}
              </label>
              <Link to="/assistant" onClick={close} className="font-semibold text-green-800">{t('voice.fullChat')}</Link>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
