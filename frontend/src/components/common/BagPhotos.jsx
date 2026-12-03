import { useState } from 'react'
import Icon from './Icon'
import TipCard from './TipCard'
import { imageUrl } from '../../lib/media'

/**
 * What's in my bag (design doc, item 44): the bag photos, up to 3, with a
 * numbered pin on each piece of gear. Hover a pin (or tap it on a phone)
 * and a card unfolds on the photo: its name and tip, and, when editing,
 * Edit and Remove. Used on the Sketcher profile and in Edit gear.
 *
 *   photos      ["/uploads/..."]  (signed links in practice)
 *   items       the bag; gear with spot {photo, x, y} gets a pin
 *   active, onActive(index)   the photo shown
 *   editing     the card has Edit and Remove; tap the photo to add gear
 *   selectedId  the pin being edited
 *   onEdit(item), onRemove(item), onSpot({ photo, x, y })
 *   busy        a line over the photo ("Finding your gear…")
 *   fitHeight   cap the photo's height ("58vh"); the pins stay on it
 *   sheet, sheetAt   a form laid over the top or bottom of the photo
 */
export default function BagPhotos({ photos, items, active = 0, onActive, editing = false, selectedId, onEdit, onRemove, onSpot, busy, fitHeight, sheet, sheetAt = 'bottom', alt = 'A bag of sketching gear' }) {
  const [open, setOpen] = useState(null) // the pin whose card is open (tap)
  const [ratio, setRatio] = useState(null) // width / height, to cap the height without moving the pins
  const photo = photos[active]
  const pins = items.filter((i) => i.spot && i.spot.photo === active)

  function tapPhoto(e) {
    if (open) return setOpen(null)
    if (!editing || !onSpot) return
    const r = e.currentTarget.getBoundingClientRect()
    onSpot({ photo: active, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height })
  }

  if (!photo) return null
  return (
    <div className="flex flex-col gap-2">
      {/* With fitHeight, the box narrows so the photo is no taller than
          that; the pins sit on the box, so they stay on the photo. */}
      <div className="relative mx-auto w-full" style={fitHeight && ratio ? { maxWidth: `calc(${fitHeight} * ${ratio})` } : undefined}>
        <img src={imageUrl(photo)} alt={alt} onClick={tapPhoto}
          onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          className={`block h-auto w-full ${editing ? 'cursor-crosshair' : ''}`} />
        {pins.map((i, n) => {
          const on = selectedId === i.id || open === i.id
          const below = i.spot.y < 0.6 // the card unfolds below a pin in the top part, above one lower down
          const right = i.spot.x > 0.6
          return (
            // The pin and its card share a hover area, so the card stays
            // open while the pointer moves onto it.
            <span key={i.id} data-selected={selectedId === i.id || undefined} className={`group absolute z-[1] -translate-x-1/2 -translate-y-1/2 hover:z-20 ${busy ? 'pointer-events-none opacity-40' : ''}`}
              style={{ left: `${i.spot.x * 100}%`, top: `${i.spot.y * 100}%`, zIndex: open === i.id ? 20 : undefined }}>
              <button type="button" aria-label={i.label} aria-expanded={open === i.id}
                onClick={(e) => { e.stopPropagation(); setOpen(open === i.id ? null : i.id) }}
                className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-xs font-bold shadow-[0_1px_4px_rgba(0,0,0,0.45)] ${
                  on ? 'border-white bg-[var(--pin-active)] text-white' : 'border-white bg-ink/80 text-white group-hover:bg-[var(--pin-active)]'
                }`}>
                {n + 1}
              </button>
              <span onClick={(e) => e.stopPropagation()}
                className={`absolute w-max min-w-[160px] max-w-[260px] ${below ? 'top-full pt-1.5' : 'bottom-full pb-1.5'} ${right ? 'right-0' : 'left-0'} ${
                  open === i.id ? 'block' : 'hidden group-hover:block'
                }`}>
                <TipCard className="gap-1.5">
                  <span className="font-semibold">{i.label}</span>
                  {i.note && <span className="text-ink/70">{i.note}</span>}
                  {!editing && i.link && (
                    <a href={i.link} target="_blank" rel="noopener noreferrer" className="font-semibold underline">Where to buy ↗</a>
                  )}
                  {editing && (
                    <span className="-mb-1 -mr-2 flex justify-end">
                      <button type="button" aria-label={`Edit ${i.label}`} data-tip="Edit" className="has-tip ed-icon-btn !h-8 !w-8"
                        onClick={() => { setOpen(null); onEdit?.(i) }}>
                        <Icon name="edit" size={15} />
                      </button>
                      <button type="button" aria-label={`Remove ${i.label}`} data-tip="Remove" className="has-tip ed-icon-btn !h-8 !w-8"
                        onClick={() => { setOpen(null); onRemove?.(i) }}>
                        <Icon name="delete" size={15} />
                      </button>
                    </span>
                  )}
                </TipCard>
              </span>
            </span>
          )
        })}
        {sheet && (
          <div className={`absolute inset-x-0 z-[25] flex max-h-full flex-col ${sheetAt === 'top' ? 'top-0' : 'bottom-0'}`}>{sheet}</div>
        )}
        {/* While the AI reads the photo: the scan line used on other
            waiting screens, a soft wash, and what is happening. */}
        {busy && (
          <span role="status" className="sc-scan absolute inset-0 z-30 flex items-center justify-center overflow-hidden bg-black/35">
            <span className="flex w-[min(80%,260px)] flex-col items-center gap-2 rounded-md bg-white/95 px-4 py-3 text-center shadow-lg">
              <span className="text-sm font-semibold text-ink">{busy}</span>
              <span className="sc-progress-bar w-full" />
            </span>
          </span>
        )}
      </div>
      {photos.length > 1 && (
        <div className="flex gap-2">
          {photos.map((p, k) => (
            <button key={p} type="button" onClick={() => { setOpen(null); onActive?.(k) }} aria-label={`Bag photo ${k + 1}`} aria-pressed={k === active}
              className={`h-14 w-14 overflow-hidden border-2 ${k === active ? 'border-ink' : 'border-transparent opacity-70'}`}>
              <img src={imageUrl(p)} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
