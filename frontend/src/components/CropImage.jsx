import { useState } from 'react'
import { cropName, cropPhoto } from '../lib/crops'

/** Verified crop photo (Wikimedia Commons) or a neutral placeholder with the crop's initial. */
export default function CropImage({ id, className = 'w-full h-full', rounded = 'rounded-xl' }) {
  const [failed, setFailed] = useState(false)
  const src = cropPhoto(id)
  const name = cropName(id)
  if (!src || failed) {
    return (
      <div className={`${className} ${rounded} crop-placeholder grid place-items-center`} role="img" aria-label={name}>
        <span className="text-xl font-bold opacity-70">{name.slice(0, 1)}</span>
      </div>
    )
  }
  return (
    <img src={src} alt={name} title={`${name} · photo: Wikimedia Commons`} loading="lazy" decoding="async"
      onError={() => setFailed(true)} className={`${className} ${rounded} object-cover bg-stone-100`} />
  )
}
