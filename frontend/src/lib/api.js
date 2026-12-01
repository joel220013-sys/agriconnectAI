import { supabase } from './supabase'
import i18n from '../i18n'

// local dev talks to the local backend; any deployed copy (Vercel, v0 preview) uses Render
const BASE = import.meta.env.VITE_API_URL
  || (['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : 'https://agriconnectai-kvuy.onrender.com')

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Call the FastAPI backend with the user's Supabase access token. Errors come back as readable messages. */
export async function api(path, { method = 'GET', body, form, timeout } = {}) {
  const { data } = await supabase.auth.getSession()
  const headers = {}
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`
  if (body) headers['Content-Type'] = 'application/json'
  const send = async () => {
    const stop = timeout ? new AbortController() : null
    const timer = stop && setTimeout(() => stop.abort(), timeout)
    try {
      return await fetch(BASE + path, { method, headers, body: form || (body ? JSON.stringify(body) : undefined), signal: stop?.signal })
    } finally { clearTimeout(timer) }
  }

  let res
  try {
    res = await send()
  } catch {
    // no connection, or the free server is waking up: retry reads once, never repeat a write
    if (method !== 'GET') throw new Error(i18n.t('common.networkError'))
    await wait(2500)
    try { res = await send() } catch { throw new Error(i18n.t('common.networkError')) }
  }
  if ([502, 503, 504].includes(res.status)) throw new Error(i18n.t('common.serverBusy'))
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { throw new Error(i18n.t('common.serverBusy')) }
  if (!res.ok) {
    const detail = json?.detail
    throw new Error(typeof detail === 'string' ? detail : detail?.[0]?.msg || `Request failed (${res.status})`)
  }
  return json
}
