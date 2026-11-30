import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { setLanguage } from '../i18n'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)   // profiles row + farmer/buyer extras
  const [loading, setLoading] = useState(true)

  const loadProfile = useCallback(async (uid) => {
    if (!uid) { setProfile(null); return null }
    const { data: p } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle()
    if (!p) { setProfile(null); return null }
    let extra = {}
    if (p.role === 'farmer') {
      const { data } = await supabase.from('farmer_profiles').select('*').eq('id', uid).maybeSingle()
      extra = { farmer: data }
    } else if (p.role === 'buyer') {
      const [{ data: b }, { data: w }] = await Promise.all([
        supabase.from('buyer_profiles').select('*').eq('id', uid).maybeSingle(),
        supabase.from('wallets').select('*').eq('buyer_id', uid).maybeSingle(),
      ])
      extra = { buyer: b, wallet: w }
    }
    const full = { ...p, ...extra }
    setProfile(full)
    if (p.preferred_language && p.preferred_language !== localStorage.getItem('lang')) setLanguage(p.preferred_language)
    return full
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await loadProfile(data.session?.user?.id)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      // defer to avoid calling Supabase inside the auth callback
      setTimeout(() => loadProfile(s?.user?.id), 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  // keep points / wallet balance live
  useEffect(() => {
    if (!profile) return
    const table = profile.role === 'buyer' ? 'wallets' : profile.role === 'farmer' ? 'farmer_profiles' : null
    if (!table) return
    const col = table === 'wallets' ? 'buyer_id' : 'id'
    const ch = supabase.channel(`me-${table}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter: `${col}=eq.${profile.id}` },
        (payload) => setProfile((p) => (p ? { ...p, [table === 'wallets' ? 'wallet' : 'farmer']: payload.new } : p)))
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [profile?.id, profile?.role])

  const value = {
    session, profile, loading,
    user: session?.user || null,
    role: profile?.role,
    refreshProfile: () => loadProfile(session?.user?.id),
    signOut: async () => { await supabase.auth.signOut(); setProfile(null) },
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)
