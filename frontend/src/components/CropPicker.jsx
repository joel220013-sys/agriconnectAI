import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CATEGORIES, cropName, getCrop, searchCrops } from '../lib/crops'
import CropImage from './CropImage'
import { inputCls } from './ui'

const PAGE = 30

/** Search ~1,250 crops by any name (English, Hindi, Kannada...), filter by category, pick by photo. */
export default function CropPicker({ value, onChange }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [shown, setShown] = useState(PAGE)
  // A typed name is searched inside the chosen category first; if nothing matches there
  // (e.g. "apple" while "Vegetables" is selected), fall back to all crops instead of an empty grid.
  const { results, widened } = useMemo(() => {
    const inCat = searchCrops(q, { category: cat })
    if (inCat.length || !q.trim() || !cat) return { results: inCat, widened: false }
    return { results: searchCrops(q), widened: true }
  }, [q, cat])
  const selected = value ? getCrop(value) : null
  // The grid collapses after a tap; on a phone the chosen crop would be off-screen, so bring it into view.
  const root = useRef(null)
  const tapped = useRef(false)
  useEffect(() => {
    if (!tapped.current || !value) return
    tapped.current = false
    root.current?.scrollIntoView({ block: 'center' })
  }, [value])

  return (
    <div ref={root} className="space-y-3">
      {selected && (
        <div className="flex items-center gap-3 rounded-xl border-2 border-green-700 bg-green-50 p-2">
          <CropImage id={selected.id} className="w-14 h-14 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{cropName(selected.id)}</div>
            <div className="text-xs text-stone-500">{t(`cropCat.${selected.category}`)}{selected.aliases?.length ? ` · ${selected.aliases.slice(0, 3).join(', ')}` : ''}</div>
          </div>
          <button type="button" className="text-sm text-green-800 font-semibold px-2" onClick={() => onChange(null)}>{t('listing.change')}</button>
        </div>
      )}
      {selected && <CropWarnings crop={selected} />}

      {!selected && (
        <>
          <input className={inputCls} type="search" value={q} autoComplete="off" placeholder={t('listing.searchCrop')}
            onChange={(e) => { setQ(e.target.value); setShown(PAGE) }} aria-label={t('listing.searchCrop')} />
          <div className="flex flex-wrap gap-1.5" role="tablist">
            {['', ...CATEGORIES].map((c) => (
              <button type="button" key={c || 'all'} role="tab" aria-selected={cat === c} onClick={() => { setCat(c); setShown(PAGE) }}
                className={`px-3 py-1.5 rounded-full border text-xs font-semibold whitespace-nowrap ${cat === c ? 'bg-green-800 text-white border-green-800' : 'bg-white border-stone-300 text-stone-700'}`}>
                {c ? t(`cropCat.${c}`) : t('common.all')}
              </button>
            ))}
          </div>
          {!q && !cat && <p className="text-xs text-stone-500">{t('listing.popular')}</p>}
          {widened && results.length > 0 && (
            <p className="text-xs text-stone-600">{t('listing.notInCategory', { q: q.trim(), cat: t(`cropCat.${cat}`) })}</p>
          )}
          {results.length === 0 ? <p className="text-sm text-stone-500 py-4 text-center">{t('listing.noCropMatch')}</p> : (
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-[26rem] overflow-auto p-0.5">
              {results.slice(0, shown).map((c) => (
                <button type="button" key={c.id} onClick={() => { tapped.current = true; onChange(c) }}
                  className="rounded-xl border border-stone-200 bg-white p-1.5 text-center hover:border-green-700 focus-visible:border-green-700">
                  <CropImage id={c.id} className="w-full aspect-square" rounded="rounded-lg" />
                  <span className="block text-xs font-medium leading-tight mt-1.5 line-clamp-2">{cropName(c.id)}</span>
                  {widened && <span className="block text-[10px] text-stone-500 leading-tight mt-0.5">{t(`cropCat.${c.category}`)}</span>}
                </button>
              ))}
            </div>
          )}
          {results.length > shown && (
            <button type="button" className="w-full text-sm font-semibold text-green-800 py-2" onClick={() => setShown((n) => n + PAGE)}>
              {t('listing.showMore', { count: results.length - shown })}
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function CropWarnings({ crop }) {
  const { t } = useTranslation()
  if (!crop?.flags?.length) return null
  return (
    <div className="space-y-1.5">
      {crop.flags.map((f) => (
        <div key={f} role="note" className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900">⚠ {t(`listing.warn_${f}`)}</div>
      ))}
    </div>
  )
}
