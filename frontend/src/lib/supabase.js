import { createClient } from '@supabase/supabase-js'

// Public by design (shipped to every browser; data is protected by Row Level Security).
// Env vars override these defaults; the secret/service key must NEVER be placed here.
const url = import.meta.env.VITE_SUPABASE_URL || 'https://cnxpvdgsjzsgcienvdyj.supabase.co'
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_mPhqf41_1NQfqIjDiWe4Kg_cCNh5--r'

export const configError = !url || !anonKey
  ? 'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in the project .env file'
  : null

export const supabase = createClient(url || 'http://localhost', anonKey || 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true },
})

/** Throw a readable error from a Supabase response. */
export function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong')
  return data
}

/** Call a Postgres RPC function and return its data (throws on error). */
export async function rpc(fn, args) {
  return unwrap(await supabase.rpc(fn, args))
}

export function publicUrl(bucket, path) {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
}
