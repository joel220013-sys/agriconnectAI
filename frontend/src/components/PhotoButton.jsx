import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

/** Take or choose a crop photo. On phones this offers both the camera and the gallery. */
export default function PhotoButton({ onPhoto, disabled, className = '' }) {
  const { t } = useTranslation()
  const input = useRef(null)
  return (
    <>
      <input ref={input} type="file" accept="image/*" className="hidden" data-testid="photo-input" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onPhoto(file) }} />
      <button type="button" disabled={disabled} onClick={() => input.current?.click()} aria-label={t('assistant.photo')} title={t('assistant.photo')}
        className={`grid place-items-center rounded-full border border-stone-300 bg-white text-green-900 hover:bg-green-50 disabled:opacity-50 ${className}`}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
        </svg>
      </button>
    </>
  )
}

/** Shrink the photo on the phone before sending it: quicker on slow networks, and location data is dropped. */
export async function shrinkPhoto(file, max = 1280) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * k)
    canvas.height = Math.round(bmp.height * k)
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close?.()
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    return blob || file
  } catch { return file }          // unusual format: the server tries to read it, and removes location data too
}

/** Form for POST /agent/ask with a photo. */
export async function photoForm(file, { language, conversation, message }) {
  const form = new FormData()
  form.append('image', await shrinkPhoto(file), 'crop.jpg')
  form.append('language', language)
  if (conversation) form.append('conversation_id', conversation)
  if (message) form.append('message', message)
  return form
}
