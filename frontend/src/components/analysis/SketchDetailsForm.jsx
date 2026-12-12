import Icon from '../common/Icon'
import InfoTip from '../common/InfoTip'
import LocationSearchField from '../common/LocationSearchField'
import LocationMap from '../common/LocationMap'
import { useState } from 'react'
import { DetailsVoiceNotes, useSketchNotes } from '../common/SketchNotes'
import Reflection from '../common/Reflection'

const NOTE_LIMIT = 500

function locationText(location) {
  if (!location) return ''
  return location.label || `${location.lat.toFixed(4)}, ${location.lon.toFixed(4)}`
}

// Who sees a shared sketch (backend app/core/visibility.py).
const VISIBILITY = [
  { key: 'members', label: 'All sketchers', note: 'Every signed-in sketcher can see it. Visitors see only a small part of the final.' },
  { key: 'followers', label: 'My followers', note: 'Only sketchers who follow you can see it.' },
  { key: 'private', label: 'Only me', note: 'No one else can see it.' },
]
const GLAZE_URL = 'https://glaze.cs.uchicago.edu/' // eslint-disable-line no-unused-vars

/**
 * The Details panel: scene title, location, event, field note and voice
 * notes, who can see it: Capture's More (design doc, item 57). The state
 * and autosave are useSketchDetails (d). Capture has its own footer.
 *
 * extra: shown after the field note ("What you draw with").
 * locationUnchanged: the location is still the one the photo gave.
 */
export default function SketchDetailsForm({ d, sketch, extra = null, locationUnchanged = false }) {
  return (
    <>
      <div className="sc-panel-body gap-[18px]">
        {/* The panel's title, as on the Color panel (November 27, 2026). */}
        <h3 className="text-white">About the sketch</h3>

        <label className="flex flex-col gap-2">
          <span className="sc-field-label">Scene title <span aria-hidden="true">*</span></span>
          <input value={d.title} onChange={(e) => d.setTitle(e.target.value)} placeholder="Untitled sketch" className="sc-field" required />
        </label>

        <div className="flex flex-col gap-2">
          <span className="sc-field-label">Location <span aria-hidden="true">*</span></span>
          {d.location && !d.editingLocation ? (
            <button
              type="button"
              onClick={() => d.setEditingLocation(true)}
              className="flex min-h-14 items-center gap-3 rounded-xl border-[1.5px] border-sc-strong bg-sc-raised py-2 pl-3.5 pr-3 text-left text-white"
            >
              <Icon name="location" size={20} className="text-sc-text3" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-lg font-medium">{locationText(d.location)}</span>
                {locationUnchanged && <span className="text-sm text-sc-text3">Detected from photo</span>}
              </span>
              <span className="text-base font-bold text-sc-guide">Change</span>
            </button>
          ) : (
            <div className="overflow-hidden rounded-xl border-[1.5px] border-sc-strong bg-sc-raised">
              <p className="px-3.5 py-2.5 text-base text-sc-text2">
                {sketch.location ? 'Search for a place, or tap the map to move the pin.' : 'No location found in the photo. Search for a place, or tap the map to set the pin.'}
              </p>
              <div className="px-2.5 pb-2.5">
                <LocationSearchField location={d.location} onLocationChange={d.setLocation} dark />
              </div>
              <LocationMap
                key={d.location?.label || 'map'}
                lat={d.location?.lat}
                lon={d.location?.lon}
                label={d.location?.label}
                editable
                hint={false}
                height="h-[170px]"
                onLocationChange={d.setLocation}
              />
              <div className="flex items-center gap-2.5 py-2 pl-3.5 pr-2">
                <span className="min-w-0 flex-1 truncate text-md font-semibold">{locationText(d.location) || 'No place set'}</span>
                <button
                  type="button"
                  disabled={!d.location}
                  onClick={() => d.setEditingLocation(false)}
                  className="h-11 whitespace-nowrap rounded-[10px] border-[1.5px] border-sc-guide px-3.5 text-base font-bold text-sc-guide disabled:opacity-40"
                >
                  Use this spot
                </button>
              </div>
            </div>
          )}
        </div>

        {/* The event this sketch was made at. Linked: the title and Remove.
            Not linked: a nearby event to confirm, or a pick from the events
            I'm Interested in. Shown only when there is something to show. */}
        {(sketch.event || d.linkable.length > 0) && (
          <div className="flex flex-col gap-2">
            <span className="sc-field-label">Event</span>
            {sketch.event ? (
              <div className="flex items-center gap-3 rounded-xl border-[1.5px] border-sc-strong bg-sc-raised py-2 pl-3.5 pr-3">
                <span className="min-w-0 flex-1 truncate text-md font-semibold">Sketched at {sketch.event.title}</span>
                <button type="button" onClick={() => d.changeEvent(null)} className="whitespace-nowrap text-base font-bold text-sc-guide">Remove link</button>
              </div>
            ) : (
              <>
                {d.linkable.find((ev) => ev.nearby) && (
                  <div className="flex items-center gap-3 rounded-xl border-[1.5px] border-sc-strong bg-sc-raised py-2 pl-3.5 pr-3">
                    <span className="min-w-0 flex-1 text-md">Was this at {d.linkable.find((ev) => ev.nearby).title}?</span>
                    <button type="button" onClick={() => d.changeEvent(d.linkable.find((ev) => ev.nearby).id)} className="whitespace-nowrap text-base font-bold text-sc-guide">Yes, link it</button>
                  </div>
                )}
                <select value="" onChange={(ev) => ev.target.value && d.changeEvent(ev.target.value)} className="sc-field sc-select" aria-label="Link to an event">
                  <option value="">Link to an event…</option>
                  {d.linkable.map((ev) => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
                </select>
              </>
            )}
            {d.eventError && <span className="text-sm text-accent">{d.eventError}</span>}
          </div>
        )}

        {/* Field Notes and Personal Reflection: the same cards as on the
            sketch page (December 12, 2026), stacked, Field Notes first. */}
        <FieldNotesCard d={d} sketchId={sketch.id} />

        {/* Only once the final is in (December 12, 2026). */}
        {sketch.final_sketch_url && <Reflection sketchId={sketch.id} dark />}

        {extra}

        {/* Who sees the sketch once it's shared, and Glaze (design doc:
            protecting sketchers' work). */}
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-1.5">
            <span className="sc-field-label">Who can see it</span>
            <InfoTip label="About Who can see it" above>
              {VISIBILITY.map((v) => <span key={v.key} className="mb-1 block"><b>{v.label}:</b> {v.note}</span>)}
              <span className="block">Your plan and progress pages are only yours until you share the final sketch.</span>
            </InfoTip>
          </span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Who can see this sketch">
            {VISIBILITY.map((v) => (
              <button key={v.key} type="button" role="radio" aria-checked={d.visibility === v.key} onClick={() => d.setVisibility(v.key)}
                className={`rounded-full border-[1.5px] px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                  d.visibility === v.key ? 'border-sc-guide bg-sc-guide text-white' : 'border-sc-border text-white hover:border-sc-strong'
                }`}>
                {v.label}
              </button>
            ))}
          </div>
        </div>
        {/* Glaze: on hold while Chan researches Glaze and Nightshade.
        <label className="flex items-start gap-2.5 text-sm text-white">
          <input type="checkbox" checked={d.glazed} onChange={(e) => d.setGlazed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-sc-guide" />
          <span>
            My final sketch is Glazed. <a href={GLAZE_URL} target="_blank" rel="noreferrer" className="underline">What is Glaze?</a>
            <span className="block text-sc-text3">Glaze, a free tool from the University of Chicago, changes your image so AI has a harder time copying your style. Glaze it before you upload.</span>
          </span>
        </label>
        */}

        {d.saveError && <p className="text-base text-accent">{d.saveError}</p>}
      </div>
    </>
  )
}

/**
 * Field Notes in Capture's Journal (December 12, 2026): a card like the
 * Personal Reflection's, collapsed until opened. The typed note autosaves
 * as before (useSketchDetails, d); voice notes record through
 * DetailsVoiceNotes. They follow the sketch: shared when it is published.
 */
function FieldNotesCard({ d, sketchId }) {
  const [open, setOpen] = useState(false)
  const rec = useSketchNotes(open ? null : sketchId) // the count, while collapsed
  const voiceCount = (rec.notes || []).filter((n) => n.kind === 'voice').length
  const typed = (d.fieldNotes || '').trim()

  return (
    <section className="flex flex-col gap-3 rounded-xl border-[1.5px] border-sc-border p-4" aria-label="Field Notes">
      <div className="flex items-center gap-2">
        <Icon name="location-outline" size={18} className="text-white" />
        <h3 className="m-0 flex-1 text-base font-bold text-white">Field Notes</h3>
        <span className="flex items-center gap-1.5 text-sm text-sc-text3"><Icon name="globe" size={14} /> Shared</span>
      </div>

      {!open ? (
        <>
          {typed
            ? <p className="m-0 line-clamp-3 whitespace-pre-line text-base leading-relaxed text-sc-text2">{d.fieldNotes}</p>
            : <p className="m-0 text-sm text-sc-text2">What is interesting about this place?</p>}
          {voiceCount > 0 && <p className="m-0 text-sm text-sc-text3">{voiceCount === 1 ? 'One voice note.' : `${voiceCount} voice notes.`}</p>}
          <button type="button" onClick={() => setOpen(true)}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-sc-strong text-sm font-semibold text-white hover:bg-white/5">
            {typed || voiceCount ? <><Icon name="edit" size={15} /> Edit field notes</> : <><Icon name="plus" size={15} /> Add field notes</>}
          </button>
        </>
      ) : (
        <>
          <label htmlFor="field-note" className="text-sm text-sc-text2">What is interesting about this place?</label>
          <textarea
            id="field-note"
            value={d.fieldNotes}
            maxLength={NOTE_LIMIT}
            onChange={(e) => d.setFieldNotes(e.target.value)}
            placeholder="Describe the surroundings, atmosphere or interesting details…"
            rows={4}
            className="sc-field min-h-[7rem] resize-y py-2.5 leading-normal"
          />
          {d.fieldNotes && <span className="self-end text-sm font-semibold text-sc-text3">{d.fieldNotes.length} / {NOTE_LIMIT}</span>}
          {/* Record a note: the AI writes it down (DetailsVoiceNotes). */}
          <button type="button" onClick={() => d.setRecordRequest((n) => n + 1)}
            className="flex items-center gap-2 self-start text-sm font-semibold text-sc-text2">
            <Icon name="mic" size={16} /> Record note
          </button>
          <DetailsVoiceNotes sketchId={sketchId} recordRequest={d.recordRequest} />
          {/* Typed notes save as you go, so this only folds the card. */}
          <button type="button" onClick={() => setOpen(false)} className="self-start text-sm font-semibold text-sc-text3 hover:text-white">Close</button>
        </>
      )}
      <p className="m-0 flex items-center gap-1.5 text-sm text-sc-text3"><Icon name="globe" size={13} /> Shared when the sketch is published.</p>
    </section>
  )
}
