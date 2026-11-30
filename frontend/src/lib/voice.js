// Voice in/out (Module 5).
// Preferred: Bhashini via backend (/voice/asr, /voice/tts) — covers Indian languages server-side.
// Fallback: browser Web Speech API (SpeechRecognition + speechSynthesis).
import { api } from './api'
import { langInfo } from '../i18n'

let bhashini = null
export async function bhashiniEnabled() {
  if (bhashini === null) {
    try { bhashini = (await api('/voice/status')).bhashini } catch { bhashini = false }
  }
  return bhashini
}

export const browserSttSupported = () => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)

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
  const chunks = []
  node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
  src.connect(node); node.connect(ctx.destination)
  return {
    async stop() {
      node.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop())
      const rate = ctx.sampleRate
      await ctx.close()
      const pcm = downsample(concat(chunks), rate, 16000)
      return encodeWav(pcm, 16000)
    },
  }
}

export async function transcribeWav(blob, lang) {
  const form = new FormData()
  form.append('language', lang)
  form.append('audio', blob, 'speech.wav')
  return (await api('/voice/asr', { method: 'POST', form })).text
}

let currentAudio = null
/** Speak text in the given language (Bhashini TTS if available, else browser voice). */
export async function speak(text, lang) {
  stopSpeaking()
  const clean = text.replace(/[*_#`>|]/g, '').replace(/\s+/g, ' ').trim()
  if (await bhashiniEnabled()) {
    try {
      const { audio_base64 } = await api('/voice/tts', { method: 'POST', body: { text: clean, language: lang } })
      currentAudio = new Audio(`data:audio/wav;base64,${audio_base64}`)
      await currentAudio.play()
      return
    } catch { /* fall through to browser voice */ }
  }
  if (!window.speechSynthesis) return
  const u = new SpeechSynthesisUtterance(clean)
  u.lang = langInfo(lang).speech
  const voice = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith(lang))
  if (voice) u.voice = voice
  speechSynthesis.speak(u)
}

export function stopSpeaking() {
  currentAudio?.pause(); currentAudio = null
  window.speechSynthesis?.cancel()
}

function concat(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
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
