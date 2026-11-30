import { supabase } from './supabase'

// local dev talks to the local backend; any deployed copy (Vercel, v0 preview) uses Render
const BASE = import.meta.env.VITE_API_URL
  || (['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : 'https://agriconnectai-kvuy.onrender.com')

/** Call the FastAPI backend with the user's Supabase access token. */
export async function api(path, { method = 'GET', body, form } = {}) {
  const { data } = await supabase.auth.getSession()
  const headers = {}
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: form || (body ? JSON.stringify(body) : undefined),
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  if (!res.ok) {
    const detail = json?.detail
    throw new Error(typeof detail === 'string' ? detail : detail?.[0]?.msg || `Request failed (${res.status})`)
  }
  return json
}
