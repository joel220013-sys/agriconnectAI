import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { langInfo } from '../i18n'
import { canListenOnDevice, invalidateServerVoice, listenBrowser, recordWav, stopSpeaking, transcribeWav, voiceSupport } from './voice'

const MAX_SECONDS = 15

/**
 * Microphone input in the user's language. Calls onFinal(text) once speech is recognised.
 * Uses the server (NVIDIA, Bhashini or Sarvam) when it supports the language, else the browser's recogniser.
 * A browser can't transcribe a saved recording, so if the server fails the mic reopens and asks the user to repeat.
 */
export function useVoiceInput(lang, { onFinal }) {
  const { t } = useTranslation()
  const [listening, setListening] = useState(false)
  const [working, setWorking] = useState(false)       // audio sent to the server, waiting for text
  const [interim, setInterim] = useState('')
  const [error, setError] = useState(null)
  const stopRef = useRef(null)
  const finalRef = useRef(onFinal)
  finalRef.current = onFinal

  useEffect(() => () => stopRef.current?.(), [])

  const listenOnDevice = useCallback((again) => {
    let finalText = ''
    const name = langInfo(lang).name
    setListening(true)
    stopRef.current = listenBrowser(lang, {
      onResult: (text, isFinal) => { setInterim(text); if (isFinal) finalText = text },
      onEnd: () => {
        stopRef.current = null; setListening(false)
        if (finalText.trim()) { setError(null); finalRef.current?.(finalText.trim()) }
      },
      onError: (code) => {
        setListening(false)
        const denied = code === 'not-allowed' || code === 'service-not-allowed'
        setError(again && denied ? t('voice.serverDown')       // this phone needs a tap to reopen the mic
          : denied ? t('voice.micDenied')
            : code === 'language-not-supported' ? t('voice.cantListen', { lang: name })
              : code === 'no-speech' ? t('voice.notHeard') : code)
      },
    })
  }, [lang, t])

  const start = useCallback(async () => {
    setError(null); setInterim(''); stopSpeaking()
    const sup = await voiceSupport(lang)
    const name = langInfo(lang).name
    if (!sup.listen) { setError(t('voice.cantListen', { lang: name })); return }
    try {
      if (sup.listen === 'server') {
        const rec = await recordWav()
        setListening(true)
        const timer = setTimeout(() => stopRef.current?.(), MAX_SECONDS * 1000)
        stopRef.current = async () => {
          clearTimeout(timer); stopRef.current = null
          setListening(false); setWorking(true)
          try {
            const text = (await transcribeWav(await rec.stop(), lang))?.trim()
            if (text) { setInterim(text); finalRef.current?.(text) } else setError(t('voice.notHeard'))
          } catch {
            invalidateServerVoice()             // e.g. voice credits used up
            if (canListenOnDevice(lang)) {
              setError(t('voice.sayAgain'))
              try { listenOnDevice(true) } catch { setListening(false); setError(t('voice.serverDown')) }
            } else setError(t('voice.serverDown'))
          } finally { setWorking(false) }
        }
        return
      }
      listenOnDevice(false)
    } catch (e) {
      setListening(false)
      setError(e?.name === 'NotAllowedError' ? t('voice.micDenied') : (e.message || String(e)))
    }
  }, [lang, t, listenOnDevice])

  const stop = useCallback(() => stopRef.current?.(), [])
  const toggle = useCallback(() => (listening ? stop() : start()), [listening, start, stop])

  return { listening, working, interim, error, start, stop, toggle, clearError: () => setError(null) }
}
