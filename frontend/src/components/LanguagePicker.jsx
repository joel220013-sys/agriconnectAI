import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hasUiTranslation, LANGUAGES, langInfo, setLanguage, uiLanguage } from '../i18n'
import { supabase } from '../lib/supabase'
import { allVoiceSupport } from '../lib/voice'
import { useAuth } from '../context/AuthContext'
import { Modal } from './ui'
import { SpeakerIcon } from './SpeakButton'
import { MicIcon } from './VoiceFab'

function GlobeIcon({ size = 16 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  )
}

/** Small badges: can this language be read aloud / heard on this device? Never colour alone — icon + word. */
function VoiceBadges({ s, code }) {
  const { t } = useTranslation()
  if (!s) return null
  if (!s.speak && !s.listen) return <span className="mt-1 block text-[10px] text-stone-400" dir="ltr">{t('voice.textOnly')}</span>
  return (
    <span className="mt-1 flex flex-wrap gap-1" dir="ltr">
      {s.speak && <span className="inline-flex items-center gap-0.5 rounded-md bg-green-100 text-green-900 px-1.5 py-0.5 text-[10px] font-medium leading-tight"><SpeakerIcon size={10} />
        {s.speakVia && s.speakVia !== code
          ? t(s.speakTranslated ? 'voice.badgeSpeakIn' : 'voice.badgeSpeakVia', { voice: langInfo(s.speakVia).name })
          : t('voice.badgeSpeak')}</span>}
      {s.listen && <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-100 text-sky-900 px-1.5 py-0.5 text-[10px] font-medium leading-tight"><MicIcon size={10} />{t('voice.badgeListen')}</span>}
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
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
      {LANGUAGES.map((l) => (
        <button key={l.code} onClick={() => pick(l.code)} lang={l.code} dir={l.rtl ? 'rtl' : 'ltr'}
          className={`rounded-xl border px-2.5 py-2 text-start transition-colors hover:border-green-700 ${i18n.language === l.code ? 'border-green-700 bg-green-50' : 'border-stone-200 bg-white'}`}>
          <span className="block text-base font-semibold leading-snug text-stone-900">{l.native}</span>
          <span className="block text-[11px] text-stone-500">{l.name}</span>
          {!hasUiTranslation(l.code) && <span className="mt-1 inline-block rounded bg-stone-100 text-stone-500 px-1.5 py-0.5 text-[10px] leading-tight" dir="ltr">
            {uiLanguage(l.code) !== 'en' ? t('voice.uiShownIn', { lang: langInfo(uiLanguage(l.code)).name }) : t('voice.uiEnglishOnly')}</span>}
          {support && <VoiceBadges s={support[l.code]} code={l.code} />}
        </button>
      ))}
    </div>
  )

  if (!compact) return grid
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="lang-compact inline-flex items-center gap-2 h-[38px] px-3 rounded-xl border border-stone-200 bg-white hover:border-green-400 text-stone-800 text-xs sm:text-sm font-bold shadow-sm transition-colors"
        aria-label={t('common.language')}
      >
        <GlobeIcon size={16} />
        <span className="hidden xl:inline text-stone-500 font-medium">{t('landing.selectLangPrompt', 'Select language')}:</span>
        <span>{langInfo(i18n.language).native}</span>
        <span className="text-[10px] opacity-70" aria-hidden="true">▾</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('landing.chooseLang')} wide>{grid}</Modal>
    </>
  )
}
