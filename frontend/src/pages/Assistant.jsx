import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { speak, stopSpeaking } from '../lib/voice'
import { useVoiceInput } from '../lib/useVoiceInput'
import { Button, Card, ErrorBox } from '../components/ui'
import SpeakButton from '../components/SpeakButton'
import AnalysisCard, { ListingLinks } from '../components/AnalysisCard'
import PhotoButton, { photoForm } from '../components/PhotoButton'
import { MicIcon } from '../components/VoiceFab'

/** Module 4 + 5 — "Krishi Mitra" multilingual AI agent with voice in/out. */
export default function Assistant() {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  const { profile } = useAuth()
  const lang = i18n.language
  const [msgs, setMsgs] = useState([])
  const [input, setInput] = useState('')
  const [conv, setConv] = useState(null)
  const [busy, setBusy] = useState(false)
  const [autoSpeak, setAutoSpeak] = useState(true)
  const [error, setError] = useState(null)
  const endRef = useRef(null)
  const usedVoice = useRef(false)
  const photos = useRef([])               // previews of photos sent, freed when leaving the page

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy])
  useEffect(() => () => { stopSpeaking(); photos.current.forEach((u) => URL.revokeObjectURL(u)) }, [])

  const answered = (r, aloud) => {
    const replyLang = r.reply_language || lang
    setConv(r.conversation_id)
    setMsgs((m) => [...m, { role: 'assistant', text: r.reply, lang: replyLang, actions: r.actions, tools: r.tools_used, analysis: r.analysis }])
    // answer in the language the user used, even when the app is set to another one
    if (aloud) speak(r.reply, replyLang, { textLang: replyLang })
  }

  const sendPhoto = async (file) => {
    if (busy) return
    const message = input.trim()
    const photo = URL.createObjectURL(file)
    photos.current.push(photo)
    setInput(''); setError(null); setBusy(true)
    setMsgs((m) => [...m, { role: 'user', text: message, photo }])
    try {
      answered(await api('/agent/ask', { method: 'POST', form: await photoForm(file, { language: lang, conversation: conv, message }), timeout: 90000 }), autoSpeak)
    } catch (e) { setError(e) } finally { setBusy(false) }
  }

  const send = async (text) => {
    const q = (text ?? input).trim()
    if (!q || busy) return
    setInput(''); setError(null)
    setMsgs((m) => [...m, { role: 'user', text: q }])
    setBusy(true)
    try {
      const voice = usedVoice.current
      const r = await api('/agent/chat', { method: 'POST', body: { message: q, conversation_id: conv, language: lang, voice }, timeout: 90000 })
      answered(r, autoSpeak && voice)
    } catch (e) { setError(e) } finally { setBusy(false); usedVoice.current = false }
  }

  const voiceIn = useVoiceInput(lang, { onFinal: (text) => { usedVoice.current = true; send(text) } })
  const listening = voiceIn.listening
  useEffect(() => { if (voiceIn.listening) setInput(voiceIn.interim) }, [voiceIn.listening, voiceIn.interim])
  const mic = () => { setError(null); voiceIn.toggle() }

  const starters = profile?.role === 'buyer' ? ['a4', 'a3', 'q5'] : ['a1', 'a2', 'a3', 'q2', 'q4', 'q5']

  return (
    <div className="assistant-page max-w-3xl mx-auto flex flex-col h-[calc(100vh-11rem)] lg:h-[calc(100vh-8rem)]">
      <div className="flex items-center justify-between mb-3 gap-2">
        <h1 className="text-xl font-bold">{t('assistant.title')}</h1>
        <div className="flex items-center gap-2">
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={autoSpeak} onChange={(e) => setAutoSpeak(e.target.checked)} /> {t('assistant.autoSpeak')}</label>
          {msgs.length > 0 && <Button size="sm" variant="ghost" onClick={() => { setMsgs([]); setConv(null) }}>{t('assistant.newChat')}</Button>}
        </div>
      </div>

      <Card className="assistant-transcript flex-1 overflow-auto p-4 space-y-3" aria-live="polite">
        {msgs.length === 0 && (
          <div className="text-center py-6">
            <p className="assistant-welcome-label">KRISHI MITRA</p>
            <p className="text-stone-600 mb-4">{t('assistant.tapToSpeak')}</p>
            <div className="flex flex-wrap gap-2 justify-center">
              {starters.map((k) => <button key={k} onClick={() => send(t(`assistant.${k}`))} className="px-3 py-2 rounded-full bg-green-50 border border-green-200 text-green-900 text-sm">{t(`assistant.${k}`)}</button>)}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-3 whitespace-pre-wrap ${m.role === 'user' ? 'bg-green-700 text-white rounded-ee-sm' : 'bg-stone-100 text-stone-900 rounded-es-sm'}`}>
              {m.photo && <img src={m.photo} alt={t('assistant.photoAlt')} className="rounded-xl max-h-52 mb-1" />}
              {m.text}
              {m.role === 'assistant' && <AnalysisCard a={m.analysis} />}
              {m.role === 'assistant' && (
                <div className="flex flex-wrap gap-2 mt-2">
                  <SpeakButton text={m.text} textLang={m.lang} compact />
                  {m.actions?.filter((a) => a.type === 'open_listing_form').map((a, j) => (
                    <Button key={j} size="sm" onClick={() => nav('/sell', { state: { prefill: a.prefill } })}> {t('assistant.openForm')}</Button>
                  ))}
                  <ListingLinks actions={m.actions} />
                  {!m.analysis && m.tools?.length > 0 && <span className="text-[11px] text-stone-400">{[...new Set(m.tools)].join(', ')}</span>}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <div role="status" data-testid="thinking" className="text-stone-500 text-sm animate-pulse">{t('assistant.thinking')}</div>}
        <div ref={endRef} />
      </Card>

      <ErrorBox error={error || voiceIn.error} />
      <form onSubmit={(e) => { e.preventDefault(); send() }} className="flex gap-2 mt-3">
        <button type="button" onClick={mic} aria-pressed={listening} disabled={voiceIn.working} aria-label={listening ? t('voice.stop') : t('common.speak')}
          className={`w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-full grid place-items-center text-white ${listening ? 'bg-red-600 animate-pulse' : voiceIn.working ? 'bg-stone-400' : 'bg-green-800 hover:bg-green-900'}`}>
          <MicIcon size={26} />
        </button>
        <PhotoButton onPhoto={sendPhoto} disabled={busy || listening || voiceIn.working} className="w-12 h-12 sm:w-14 sm:h-14 shrink-0" />
        <input className="flex-1 min-w-0 rounded-2xl border border-stone-300 px-3 sm:px-4 text-base" value={input} onChange={(e) => setInput(e.target.value)}
          placeholder={listening ? t('assistant.listening') : t('assistant.placeholder')} lang={lang} />
        <Button type="submit" disabled={!input.trim()} loading={busy}>{t('assistant.send')}</Button>
      </form>
    </div>
  )
}
