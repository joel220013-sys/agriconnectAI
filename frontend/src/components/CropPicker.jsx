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
        <div className="flex items-center gap-3 rounded-2xl border-2 border-green-400 bg-green-50 p-2.5">
          <CropImage id={selected.id} className="w-16 h-16 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-heading text-lg font-bold text-stone-950">{cropName(selected.id)}</div>
            <div className="text-xs text-stone-500">{t(`cropCat.${selected.category}`)}{selected.aliases?.length ? ` · ${selected.aliases.slice(0, 3).join(', ')}` : ''}</div>
          </div>
          <button type="button" className="shrink-0 rounded-xl bg-white border border-stone-200 text-sm text-green-800 font-bold px-3 py-2" onClick={() => onChange(null)}>{t('listing.change')}</button>
        </div>
      )}
      {selected && <CropWarnings crop={selected} />}

      {!selected && (
        <>
          <input className={inputCls} type="search" value={q} autoComplete="off" placeholder={t('listing.searchCrop')}
            onChange={(e) => { setQ(e.target.value); setShown(PAGE) }} aria-label={t('listing.searchCrop')} />
          <div className="chip-row" role="tablist">
            {['', ...CATEGORIES].map((c) => (
              <button type="button" key={c || 'all'} role="tab" aria-selected={cat === c} onClick={() => { setCat(c); setShown(PAGE) }}
                className={`px-3.5 py-2 rounded-full border text-xs font-bold whitespace-nowrap transition ${cat === c ? 'bg-stone-900 text-white border-stone-900' : 'bg-white border-stone-200 text-stone-600 hover:border-stone-300'}`}>
                {c ? t(`cropCat.${c}`) : t('common.all')}
              </button>
            ))}
          </div>
          {!q && !cat && <p className="text-xs text-stone-500">{t('listing.popular')}</p>}
          {widened && results.length > 0 && (
            <p className="text-xs text-stone-600">{t('listing.notInCategory', { q: q.trim(), cat: t(`cropCat.${cat}`) })}</p>
          )}
          {results.length === 0 ? <p className="text-sm text-stone-500 py-4 text-center">{t('listing.noCropMatch')}</p> : (
            <div className="grid grid-cols-2 min-[420px]:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3 p-0.5">
              {results.slice(0, shown).map((c) => (
                <button type="button" key={c.id} onClick={() => { tapped.current = true; onChange(c) }}
                  className="group rounded-2xl border border-stone-200 bg-white p-1.5 pb-2 text-center shadow-sm transition hover:-translate-y-0.5 hover:border-green-400 hover:shadow-md focus-visible:border-green-500">
                  <CropImage id={c.id} className="w-full aspect-square" rounded="rounded-xl" />
                  <span className="block text-[13px] font-bold text-stone-800 leading-tight mt-2 line-clamp-2">{cropName(c.id)}</span>
                  {widened && <span className="block text-[10px] text-stone-500 leading-tight mt-0.5">{t(`cropCat.${c.category}`)}</span>}
                </button>
              ))}
            </div>
          )}
          {results.length > shown && (
            <button type="button" className="w-full rounded-2xl border border-dashed border-stone-300 text-sm font-bold text-green-800 py-3 hover:bg-white" onClick={() => setShown((n) => n + PAGE)}>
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
