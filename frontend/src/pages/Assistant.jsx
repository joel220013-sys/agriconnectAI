import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { bhashiniEnabled, browserSttSupported, listenBrowser, recordWav, speak, stopSpeaking, transcribeWav } from '../lib/voice'
import { Button, Card, ErrorBox } from '../components/ui'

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
  const [listening, setListening] = useState(false)
  const [autoSpeak, setAutoSpeak] = useState(true)
  const [error, setError] = useState(null)
  const stopRef = useRef(null)
  const endRef = useRef(null)
  const usedVoice = useRef(false)

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy])
  useEffect(() => () => stopSpeaking(), [])

  const send = async (text) => {
    const q = (text ?? input).trim()
    if (!q || busy) return
    setInput(''); setError(null)
    setMsgs((m) => [...m, { role: 'user', text: q }])
    setBusy(true)
    try {
      const voice = usedVoice.current
      const r = await api('/agent/chat', { method: 'POST', body: { message: q, conversation_id: conv, language: lang, voice } })
      setConv(r.conversation_id)
      setMsgs((m) => [...m, { role: 'assistant', text: r.reply, actions: r.actions, tools: r.tools_used }])
      if (autoSpeak && voice) speak(r.reply, lang)
    } catch (e) { setError(e) } finally { setBusy(false); usedVoice.current = false }
  }

  const mic = async () => {
    if (listening) { stopRef.current?.(); return }
    setError(null); stopSpeaking()
    usedVoice.current = true
    if (await bhashiniEnabled()) {
      try {
        const rec = await recordWav()
        setListening(true)
        stopRef.current = async () => {
          setListening(false)
          const text = await transcribeWav(await rec.stop(), lang)
          if (text) send(text)
        }
      } catch (e) { setError(e) }
      return
    }
    if (!browserSttSupported()) { setError(t('assistant.voiceUnsupported')); return }
    setListening(true)
    let finalText = ''
    stopRef.current = listenBrowser(lang, {
      onResult: (text, isFinal) => { setInput(text); if (isFinal) finalText = text },
      onEnd: () => { setListening(false); if (finalText) send(finalText) },
      onError: (e) => { setListening(false); setError(e === 'not-allowed' ? 'Microphone permission denied' : e) },
    })
  }

  const starters = profile?.role === 'buyer' ? ['q1', 'q5', 'q6'] : ['q1', 'q2', 'q3', 'q4', 'q5', 'q6']

  return (
    <div className="max-w-3xl mx-auto flex flex-col h-[calc(100vh-11rem)] lg:h-[calc(100vh-8rem)]">
      <div className="flex items-center justify-between mb-3 gap-2">
        <h1 className="text-xl font-bold"> {t('assistant.title')}</h1>
        <div className="flex items-center gap-2">
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={autoSpeak} onChange={(e) => setAutoSpeak(e.target.checked)} /> {t('assistant.autoSpeak')}</label>
          {msgs.length > 0 && <Button size="sm" variant="ghost" onClick={() => { setMsgs([]); setConv(null) }}>{t('assistant.newChat')}</Button>}
        </div>
      </div>

      <Card className="flex-1 overflow-auto p-4 space-y-3" aria-live="polite">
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
              {m.text}
              {m.role === 'assistant' && (
                <div className="flex flex-wrap gap-2 mt-2">
                  <button className="text-xs text-green-800 font-semibold" onClick={() => speak(m.text, lang)}> {t('common.listen')}</button>
                  {m.actions?.filter((a) => a.type === 'open_listing_form').map((a, j) => (
                    <Button key={j} size="sm" onClick={() => nav('/sell', { state: { prefill: a.prefill } })}> {t('assistant.openForm')}</Button>
                  ))}
                  {m.tools?.length > 0 && <span className="text-[11px] text-stone-400"> {[...new Set(m.tools)].join(', ')}</span>}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <div className="text-stone-500 text-sm animate-pulse"> {t('assistant.thinking')}</div>}
        <div ref={endRef} />
      </Card>

      <ErrorBox error={error} />
      <form onSubmit={(e) => { e.preventDefault(); send() }} className="flex gap-2 mt-3">
        <button type="button" onClick={mic} aria-pressed={listening} aria-label={t('common.speak')}
          className={`w-14 h-14 shrink-0 rounded-full text-2xl grid place-items-center text-white ${listening ? 'bg-red-600 animate-pulse' : 'bg-amber-500'}`}>
          {listening ? 'Stop' : t('common.speak')}
        </button>
        <input className="flex-1 rounded-2xl border border-stone-300 px-4 text-base" value={input} onChange={(e) => setInput(e.target.value)}
          placeholder={listening ? t('assistant.listening') : t('assistant.placeholder')} lang={lang} />
        <Button type="submit" size="lg" disabled={!input.trim()} loading={busy}>{t('assistant.send')}</Button>
      </form>
    </div>
  )
}
