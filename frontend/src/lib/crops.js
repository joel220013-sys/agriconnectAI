// Crop catalogue (~1,250 crops) loaded once at start-up and kept in memory.
import { supabase } from './supabase'
import i18n from '../i18n'

let CROPS = []
let BY_ID = {}

const COLS = 'id,name_en,category,default_unit,units,aliases,flags,blocked,india_rank,image_url,image_page,image_confidence'

export async function loadCrops() {
  if (CROPS.length) return
  const rows = []
  for (let from = 0; ; from += 1000) {   // the API returns at most 1,000 rows per request
    const { data, error } = await supabase.from('crops').select(COLS)
      .order('india_rank', { ascending: true, nullsFirst: false }).order('name_en').range(from, from + 999)
    if (error) throw error
    rows.push(...data)
    if (data.length < 1000) break
  }
  CROPS = rows
  BY_ID = Object.fromEntries(rows.map((c) => [c.id, c]))
}

export const allCrops = () => CROPS
export const getCrop = (id) => BY_ID[id]

/** Crop name in the current language (falls back to the English catalogue name). */
export function cropName(id) {
  return i18n.t(`crops.${id}`, { defaultValue: BY_ID[id]?.name_en || id })
}

/** Only verified photos are shown (high/medium confidence); others get a placeholder. */
export function cropPhoto(id) {
  const c = BY_ID[id]
  return c && (c.image_confidence === 'high' || c.image_confidence === 'medium') ? c.image_url : null
}

const clean = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()

/** Search by English name, local/Indian names (aliases) or translated name. Common Indian crops rank first. */
export function searchCrops(query, { category, includeBlocked = false } = {}) {
  const q = clean(query)
  const list = CROPS.filter((c) => (includeBlocked || !c.blocked) && (!category || c.category === category))
  if (!q) return list
  const scored = []
  for (const c of list) {
    const names = [c.name_en, cropName(c.id), ...(c.aliases || [])].map(clean)
    let s = 0
    for (const n of names) {
      if (n === q) s = Math.max(s, 100)
      else if (n.startsWith(q)) s = Math.max(s, 60)
      else if (n.split(' ').some((w) => w.startsWith(q))) s = Math.max(s, 40)
      else if (q.length >= 3 && n.includes(q)) s = Math.max(s, 20)
    }
    if (s) scored.push([s + (c.india_rank ? 10 : 0), c])
  }
  return scored.sort((a, b) => b[0] - a[0]).map(([, c]) => c)
}

export const CATEGORIES = ['cereal', 'pulse', 'vegetable', 'fruiting_veg', 'leafy', 'root_tuber', 'fruit', 'citrus', 'spice',
  'oilseed', 'nut_seed', 'plantation', 'beverage', 'sugar', 'fibre', 'flower', 'ornamental', 'medicinal', 'aromatic',
  'mushroom', 'fodder', 'aquatic', 'microgreen', 'timber', 'dye', 'bioenergy', 'indigenous', 'regulated']
