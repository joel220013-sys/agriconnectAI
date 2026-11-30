import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LANGUAGES, langInfo, setLanguage } from '../i18n'
import { supabase } from '../lib/supabase'
import { allVoiceSupport } from '../lib/voice'
import { useAuth } from '../context/AuthContext'
import { Modal } from './ui'
import { SpeakerIcon } from './SpeakButton'
import { MicIcon } from './VoiceFab'

/** Small badges: can this language be read aloud / heard on this device? Never colour alone — icon + word. */
function VoiceBadges({ s, code }) {
  const { t } = useTranslation()
  if (!s) return null
  if (!s.speak && !s.listen) return <span className="mt-1.5 block text-[11px] text-stone-400" dir="ltr">{t('voice.textOnly')}</span>
  return (
    <span className="mt-1.5 flex flex-wrap gap-1" dir="ltr">
      {s.speak && <span className="inline-flex items-center gap-0.5 rounded-full bg-green-100 text-green-900 px-1.5 py-0.5 text-[11px] font-semibold"><SpeakerIcon size={11} />
        {s.speakVia && s.speakVia !== code
          ? t(s.speakTranslated ? 'voice.badgeSpeakIn' : 'voice.badgeSpeakVia', { voice: langInfo(s.speakVia).name })
          : t('voice.badgeSpeak')}</span>}
      {s.listen && <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-100 text-sky-900 px-1.5 py-0.5 text-[11px] font-semibold"><MicIcon size={11} />{t('voice.badgeListen')}</span>}
    </span>
  )
}

/** Language chooser for all 22 scheduled languages + English. Saves to profile when logged in. */
export default function LanguagePicker({ compact, onPick }) {
  const { t, i18n } = useTranslation()
  const { user, refreshProfile } = useAuth() || {}
  const [open, setOpen] = useState(false)
  const [support, setSupport] = useState(null)   // what voice can do per language on this device
  const showGrid = !compact || open
  useEffect(() => { if (showGrid && !support) allVoiceSupport().then(setSupport).catch(() => {}) }, [showGrid, support])

  const pick = async (code) => {
    await setLanguage(code)
    setOpen(false)
    onPick?.(code)
    if (user) {
      await supabase.from('profiles').update({ preferred_language: code }).eq('id', user.id)
      refreshProfile?.()
    }
  }

  const grid = (
    <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]">
      {LANGUAGES.map((l) => (
        <button key={l.code} onClick={() => pick(l.code)} lang={l.code} dir={l.rtl ? 'rtl' : 'ltr'}
          className={`rounded-xl border px-3 py-3 text-start hover:border-green-700 ${i18n.language === l.code ? 'border-green-700 bg-green-50' : 'border-stone-200'}`}>
          <span className="block text-lg font-semibold">{l.native}</span>
          <span className="block text-xs text-stone-500">{l.name}</span>
          {support && <VoiceBadges s={support[l.code]} code={l.code} />}
        </button>
      ))}
    </div>
  )

  if (!compact) return grid
  return (
    <>
      <button onClick={() => setOpen(true)} className="px-2.5 py-1.5 rounded-lg hover:bg-white/10 text-sm font-semibold" aria-label={t('common.language')}>
         <span className="hidden sm:inline">{langInfo(i18n.language).native}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('landing.chooseLang')} wide>{grid}</Modal>
    </>
  )
}
