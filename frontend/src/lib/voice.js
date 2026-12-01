// Voice in/out for all 23 app languages (Module 5).
//
// For each language the best available engine is used:
//   speak : server (NVIDIA / Bhashini / Sarvam)  ->  a matching voice installed on the device  ->  none
//   listen: server (NVIDIA / Bhashini / Sarvam)  ->  the browser's speech recognition          ->  none
// Text is never read with a voice of another language: if the UI text isn't translated yet,
// it is translated first (Bhashini / Claude via the backend), else read in English.
import { api } from './api'
import { supabase } from './supabase'
import { LANGUAGES, hasUiTranslation, langInfo, uiLanguage } from '../i18n'

// ---------- what can be done in each language ----------
let serverP = null
/** Server-side voice support per language (cached for the session). */
export function serverVoice() {
  if (!serverP) {
    const asked = api('/voice/languages').catch(() => {
      if (serverP === asked) serverP = null                  // one failed check must not switch server voice off: ask again next time
      return { engine: null, languages: {} }
    })
    serverP = asked
  }
  return serverP
}

/** Forget what the server offered (e.g. its voice credits ran out) so the next try re-checks and can use the device. */
export function invalidateServerVoice() { serverP = null }

// voice support depends on who is logged in: ask again when the user changes
let voiceUser
supabase?.auth.onAuthStateChange((_event, session) => {
  const id = session?.user?.id || null
  if (id !== voiceUser) { voiceUser = id; serverP = null }
})

/** Voices installed on this device/browser (they load asynchronously in Chrome). */
export function deviceVoices() {
  if (!window.speechSynthesis) return Promise.resolve([])
  const now = speechSynthesis.getVoices()
  if (now.length) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 1500)
  })
}

const base = (tag) => (tag || '').toLowerCase().replace('_', '-').split('-')[0]

/** Best device voice for a language: same language, preferring natural/online voices and the Indian locale. */
function deviceVoiceFor(voices, lang) {
  const tag = langInfo(lang).speech.toLowerCase()
  const want = base(tag)
  const score = (v) => (v.lang.toLowerCase().replace('_', '-') === tag ? 4 : 0) + (/natural|online|google/i.test(v.name) ? 2 : 0) + (v.localService ? 0 : 1)
  return voices.filter((v) => base(v.lang) === want).sort((a, b) => score(b) - score(a))[0] || null
}

// Languages the browser's own speech recognition (Chrome/Edge, Android) handles well.
const DEVICE_STT = new Set(['en', 'hi', 'bn', 'gu', 'kn', 'ml', 'mr', 'ta', 'te', 'ur', 'ne', 'pa'])
export const browserSttSupported = () => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
/** Can this phone or browser itself turn speech in `lang` into text? */
export const canListenOnDevice = (lang) => browserSttSupported() && DEVICE_STT.has(lang)

/**
 * { speak, listen, translate, speakVia } for one language. speak/listen are 'server' | 'device' | null;
 * speakVia is the language whose voice reads it (e.g. Maithili is read with the Hindi voice).
 */
export async function voiceSupport(lang) {
  const [server, voices] = await Promise.all([serverVoice(), deviceVoices()])
  const s = server.languages?.[lang] || {}
  const native = s.tts && s.tts_voice === lang
  const device = deviceVoiceFor(voices, lang)
  return {
    // a native voice on the server or device beats a neighbouring language's voice
    speak: native ? 'server' : device ? 'device' : s.tts ? 'server' : null,
    speakVia: native || device ? lang : s.tts ? s.tts_voice : null,
    speakTranslated: !native && !device && !!s.tts_translated,
    listen: s.asr ? 'server' : canListenOnDevice(lang) ? 'device' : null,
    translate: lang === 'en' || hasUiTranslation(lang) || !!s.translation,
  }
}

/** voiceSupport for all 23 languages, keyed by code. */
export async function allVoiceSupport() {
  const out = {}
  await Promise.all(LANGUAGES.map(async (l) => { out[l.code] = await voiceSupport(l.code) }))
  return out
}

/** The language UI strings are actually written in for `lang` (e.g. Hindi for Maithili until it is translated). */
export const uiTextLang = (lang) => uiLanguage(lang)

// ---------- speaking ----------
let currentAudio = null
let speakToken = 0

const clean = (text) => String(text || '').replace(/[*_#`>|]/g, '').replace(/\s+/g, ' ').trim()

/** Split long text into sentence-sized pieces (browsers cut off long utterances). */
function chunks(text, max = 220) {
  const parts = text.match(/(?:[^.!?।॥\n]|\.(?=\d))+[.!?।॥]?/g) || [text]      // "1.8" stays together
  const out = []
  let cur = ''
  for (const p of parts) {
    if ((cur + p).length > max && cur) { out.push(cur.trim()); cur = '' }
    cur += p
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/**
 * Speak `text` in `lang`. `textLang` is the language the text is written in (default: same).
 * Resolves to { ok, engine, lang } — ok=false with reason 'no-voice' when nothing can speak this language.
 */
export async function speak(text, lang, { textLang = lang, onEnd: onEndRaw } = {}) {
  stopSpeaking()
  const token = ++speakToken
  // onEnd fires exactly once: when speech finishes, fails, or is stopped by anyone
  let ended = false
  const onEnd = () => { if (!ended) { ended = true; stopListeners.delete(onEnd); onEndRaw?.() } }
  stopListeners.add(onEnd)
  let say = clean(text)
  if (!say) { onEnd(); return { ok: false, reason: 'empty' } }
  let sayLang = textLang
  // languages with no voice of their own (e.g. Kashmiri) are spoken in the language the server reads them in
  const want = await voiceSupport(lang)
  const speakLang = want.speakTranslated ? want.speakVia : lang

  if (textLang !== speakLang) {                              // translate first so the voice matches the words
    try {
      say = clean((await api('/voice/translate', { method: 'POST', body: { text: say, source: textLang, target: speakLang } })).text)
      sayLang = speakLang
    } catch { invalidateServerVoice() /* no translation engine: read it in the language it is written in */ }
  }
  if (token !== speakToken) return { ok: false, reason: 'cancelled' }

  const sup = await voiceSupport(sayLang)
  if (sup.speak === 'server') {
    try {
      const r = await playFromServer(chunks(say, 170), sayLang, token, onEnd)
      if (token !== speakToken) return { ok: false, reason: 'cancelled' }
      return { ok: true, engine: 'server', lang: sayLang, voiceLang: r.voice_language || sayLang, translated: !!r.translated }
    } catch {
      if (token !== speakToken) return { ok: false, reason: 'cancelled' }
      invalidateServerVoice()                                /* fall through to the device voice */
    }
  }
  return speakOnDevice(chunks(say), sayLang, token, onEnd)
}

/**
 * Play the first sentence as soon as it is ready, while the next one is being prepared. One audio player is
 * reused, because phones may block new players that were not started by a tap. If a later sentence fails,
 * the device's own voice reads the rest. Throws when even the first sentence cannot be played.
 */
async function playFromServer(parts, lang, token, onEnd) {
  const get = (i) => api('/voice/tts', { method: 'POST', body: { text: parts[i], language: lang }, timeout: 45000 })
  const audio = new Audio()
  const play = async (r, i) => {
    const next = i + 1 < parts.length ? get(i + 1) : null
    next?.catch(() => {})                                    // handled below, when it is needed
    const rest = async () => {
      if (token !== speakToken) return
      if (!next) { onEnd(); return }
      try {
        const ready = await next
        if (token === speakToken) await play(ready, i + 1)
      } catch {
        if (token === speakToken) { invalidateServerVoice(); speakOnDevice(parts.slice(i + 1), lang, token, onEnd) }
      }
    }
    audio.onended = rest
    audio.onerror = i > 0 ? rest : null                      // the first sentence's error is thrown by play()
    audio.src = `data:${r.format === 'mp3' ? 'audio/mpeg' : 'audio/wav'};base64,${r.audio_base64}`
    await audio.play()
  }
  const first = await get(0)
  if (token !== speakToken) return first
  currentAudio = audio
  await play(first, 0)
  return first
}

async function speakOnDevice(pieces, sayLang, token, onEnd) {
  const voice = deviceVoiceFor(await deviceVoices(), sayLang)
  if (token !== speakToken) return { ok: false, reason: 'cancelled' }
  if (!voice) { onEnd(); return { ok: false, reason: 'no-voice', lang: sayLang } }
  pieces.forEach((piece, i) => {
    const u = new SpeechSynthesisUtterance(piece)
    u.voice = voice
    u.lang = voice.lang
    u.rate = 0.95                                            // a little slower: easier to follow
    if (i === pieces.length - 1) { u.onend = onEnd; u.onerror = onEnd }
    speechSynthesis.speak(u)
  })
  return { ok: true, engine: 'device', lang: sayLang, voiceLang: sayLang }
}

const stopListeners = new Set()

export function stopSpeaking() {
  speakToken++
  currentAudio?.pause(); currentAudio = null
  window.speechSynthesis?.cancel()
  const pending = [...stopListeners]
  stopListeners.clear()
  pending.forEach((fn) => fn())
}

// ---------- listening ----------
/** Browser speech recognition. Returns a stop() function. */
export function listenBrowser(lang, { onResult, onEnd, onError }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition
  const rec = new SR()
  rec.lang = langInfo(lang).speech
  rec.interimResults = true
  rec.maxAlternatives = 1
  rec.onresult = (e) => {
    const text = Array.from(e.results).map((r) => r[0].transcript).join(' ')
    onResult(text, e.results[e.results.length - 1].isFinal)
  }
  rec.onerror = (e) => onError?.(e.error)
  rec.onend = () => onEnd?.()
  rec.start()
  return () => rec.stop()
}

/** Record 16 kHz mono WAV from the microphone (for Bhashini ASR). Returns { stop(): Promise<Blob> }. */
export async function recordWav() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const ctx = new AudioContext()
  const src = ctx.createMediaStreamSource(stream)
  const node = ctx.createScriptProcessor(4096, 1, 1)
  const buffers = []
  node.onaudioprocess = (e) => buffers.push(new Float32Array(e.inputBuffer.getChannelData(0)))
  src.connect(node); node.connect(ctx.destination)
  return {
    async stop() {
      node.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop())
      const rate = ctx.sampleRate
      await ctx.close()
      return encodeWav(downsample(concat(buffers), rate, 16000), 16000)
    },
  }
}

export async function transcribeWav(blob, lang) {
  const form = new FormData()
  form.append('language', lang)
  form.append('audio', blob, 'speech.wav')
  return (await api('/voice/asr', { method: 'POST', form, timeout: 60000 })).text
}

function concat(parts) {
  const out = new Float32Array(parts.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of parts) { out.set(c, o); o += c.length }
  return out
}

function downsample(buf, from, to) {
  if (from === to) return buf
  const ratio = from / to
  const out = new Float32Array(Math.floor(buf.length / ratio))
  for (let i = 0; i < out.length; i++) out[i] = buf[Math.floor(i * ratio)]
  return out
}

function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)))
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true))
  return new Blob([buf], { type: 'audio/wav' })
}

// ---------- preferences ----------
export const autoReadEnabled = () => localStorage.getItem('autoRead') === '1'
export const setAutoRead = (on) => localStorage.setItem('autoRead', on ? '1' : '0')
