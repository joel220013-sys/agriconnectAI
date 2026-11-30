import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '../../lib/supabase'
import { Card, Empty, Field, inputCls, Loading, PhotoBanner } from '../../components/ui'
import ListingCard from '../../components/ListingCard'
import { allCrops, cropName } from '../../lib/crops'

/** Buyer search: crop, district, grade, quantity and price filters (Module 2). */
export default function Browse() {
  const { t } = useTranslation()
  const [q, setQ] = useState({ crop: '', state: '', district: '', grade: '', minQty: '', maxPrice: '' })
  const [rows, setRows] = useState(null)


  useEffect(() => {
    let query = supabase.from('listings').select('*').eq('status', 'active')
      .or(`bid_end_at.is.null,bid_end_at.gt."${new Date().toISOString()}"`)   // hide listings whose bidding has ended
      .order('created_at', { ascending: false }).limit(60)
    if (q.crop) query = query.eq('crop_id', q.crop)
    if (q.state) query = query.ilike('state', `%${q.state}%`)
    if (q.district) query = query.ilike('district', `%${q.district}%`)
    if (q.grade) query = query.eq('quality_grade', q.grade)
    if (q.minQty) query = query.gte('quantity', Number(q.minQty))
    if (q.maxPrice) query = query.lte('min_price', Number(q.maxPrice))
    const h = setTimeout(() => query.then(({ data }) => setRows(data || [])), 250)
    return () => clearTimeout(h)
  }, [q])

  // new listings appear live
  useEffect(() => {
    const ch = supabase.channel('browse')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'listings' }, (p) => {
        setRows((xs) => {
          if (!xs) return xs
          const rest = xs.filter((x) => x.id !== p.new.id)
          return p.new.status === 'active' && (!q.crop || p.new.crop_id === q.crop) ? [p.new, ...rest] : rest
        })
      }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [q.crop])

  const set = (k) => (e) => setQ({ ...q, [k]: e.target.value })
  return (
    <div>
      <PhotoBanner image="/images/produce-market.png" label={t('landing.featuresEyebrow')} title={t('buyer.find')} detail={t('landing.sub')} className="browse-banner" />
      <Card className="p-4 mb-5 grid grid-cols-2 lg:grid-cols-6 gap-3">
        <Field label={t('listing.crop')}>
          <select className={inputCls} value={q.crop} onChange={set('crop')}>
            <option value="">{t('common.all')}</option>
            <optgroup label={t('listing.popularShort')}>{allCrops().filter((c) => c.india_rank && !c.blocked).map((c) => <option key={c.id} value={c.id}>{cropName(c.id)}</option>)}</optgroup>
            <optgroup label={t('listing.allCrops')}>{allCrops().filter((c) => !c.india_rank && !c.blocked).sort((a, b) => cropName(a.id).localeCompare(cropName(b.id))).map((c) => <option key={c.id} value={c.id}>{cropName(c.id)}</option>)}</optgroup>
          </select>
        </Field>
        <Field label={t('common.state')}><input className={inputCls} value={q.state} onChange={set('state')} /></Field>
        <Field label={t('buyer.district')}><input className={inputCls} value={q.district} onChange={set('district')} /></Field>
        <Field label={t('listing.grade')}>
          <select className={inputCls} value={q.grade} onChange={set('grade')}>
            <option value="">{t('common.all')}</option>{['A', 'B', 'C'].map((g) => <option key={g} value={g}>{t(`listing.grade${g}`)}</option>)}
          </select>
        </Field>
        <Field label={`${t('common.quantity')} ≥`}><input className={inputCls} type="number" min="0" value={q.minQty} onChange={set('minQty')} /></Field>
        <Field label={t('buyer.maxPrice')}><input className={inputCls} type="number" min="0" value={q.maxPrice} onChange={set('maxPrice')} /></Field>
      </Card>
      {!rows ? <Loading /> : rows.length === 0 ? <Card><Empty>{t('buyer.noResults')}</Empty></Card> : (
        <>
          <p className="text-sm text-stone-500 mb-3">{t('buyer.results', { count: rows.length })}</p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{rows.map((l) => <ListingCard key={l.id} l={l} />)}</div>
        </>
      )}
    </div>
  )
}
