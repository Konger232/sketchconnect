import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import ConfirmDialog from './ConfirmDialog'
import Icon from './Icon'
import NoteRecorder from './NoteRecorder'
import { api } from '../../lib/api'
import { NoteRow, clock, noteOrigin, useSketchNotes } from './SketchNotes'
import { timeLabel } from '../../lib/media'

/**
 * A Journal card (December 12, 2026): Field Notes or Personal Reflection,
 * one component, on the sketch page (light) and in Capture's Journal and
 * the Upload sketch window (dark). The only real difference is privacy:
 *
 *   field        about the place. Shared with the sketch; the coach reads
 *                it. Typed (sketches.field_notes) and voice notes ('voice').
 *   reflection   what the sketcher wants to remember. Only ever its owner's,
 *                never sent to the coach, only once the final is in. Typed
 *                (/api/sketches/{id}/reflection) and voice ('reflection').
 *
 * Collapsed until opened; the header counts what is inside, e.g.
 * "Personal Reflection (2)".
 *
 *   kind       'field' | 'reflection'
 *   sketchId
 *   dark       dark panels (Capture, Upload sketch)
 *   owner      the sketcher themselves; others read field notes only
 *   sketch     for field notes on the sketch page: field_notes, and for
 *              others shared_notes (the voice notes' text)
 *   value, onChange   Capture's field notes: the typed note autosaves
 *              through the details form; the card does not save it itself
 *   deferred   Upload sketch before the final is in: the reflection is
 *              held and sent by ref.flush() once the final is saved
 */
const KINDS = {
  field: {
    title: 'Field Notes', icon: 'location-outline', badgeIcon: 'globe', badge: 'Shared',
    footer: 'Shared when the sketch is published.',
    prompt: 'What is interesting about this place?',
    blurb: 'What is interesting about this place?',
    placeholder: 'Describe the surroundings, atmosphere or interesting details…',
    limit: 500, voiceKind: 'voice', record: 'Record note', add: 'Add field notes', edit: 'Edit field notes',
    load: null, // comes with the sketch
    save: (id, text) => api.put(`/api/sketches/${id}`, { field_notes: text }).then(({ data }) => data.field_notes || ''),
  },
  reflection: {
    title: 'Personal Reflection', icon: 'book', badgeIcon: 'lock', badge: 'Private',
    footer: 'Only visible to you.',
    prompt: 'What would you like to remember about this experience?',
    blurb: 'Every sketch holds a story. What would you like to remember?',
    placeholder: 'A memory, a feeling, a discovery or something meaningful about this experience…',
    limit: 2000, voiceKind: 'reflection', record: 'Record reflection', add: 'Add reflection', edit: 'Add reflection notes',
    load: (id) => api.get(`/api/sketches/${id}/reflection`).then(({ data }) => data.text || ''),
    save: (id, text) => api.put(`/api/sketches/${id}/reflection`, { text }).then(({ data }) => data.text || ''),
  },
}
const EXT = { 'audio/mp4': 'm4a', 'audio/webm': 'webm' }

const JournalCard = forwardRef(function JournalCard(
  { kind, sketchId, dark = false, owner = true, sketch = null, value, onChange, deferred = false }, ref) {
  const k = KINDS[kind]
  const controlled = typeof onChange === 'function'
  const [saved, setSaved] = useState(kind === 'field' ? (sketch?.field_notes || '') : '')
  const [draft, setDraft] = useState(saved)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false) // autosaving
  const [error, setError] = useState(null)
  const [recording, setRecording] = useState(false)
  const [held, setHeld] = useState([]) // deferred recordings
  const [removing, setRemoving] = useState(null)
  const rec = useSketchNotes(owner && !deferred ? sketchId : null)

  useEffect(() => {
    if (kind === 'field') { const t = sketch?.field_notes || ''; setSaved(t); if (!open) setDraft(t) }
  }, [sketch?.field_notes]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!k.load || deferred || !owner || !sketchId) return
    k.load(sketchId).then((t) => { setSaved(t); setDraft(t) }).catch(() => {})
  }, [kind, sketchId, deferred, owner]) // eslint-disable-line react-hooks/exhaustive-deps

  // Upload sketch: after the final is saved. Throws on a refusal.
  useImperativeHandle(ref, () => ({
    async flush() {
      const t = draft.trim()
      if (t) await k.save(sketchId, t)
      for (const r of held) {
        const form = new FormData()
        form.append('kind', k.voiceKind)
        form.append('duration_s', String(r.seconds))
        form.append('file', r.blob, `${k.voiceKind}.${EXT[r.type] || 'bin'}`)
        await api.post(`/api/sketches/${sketchId}/notes`, form)
      }
      setHeld([])
    },
  }), [draft, held, sketchId, k])

  const text = controlled ? (value || '') : draft
  const shownText = controlled ? (value || '') : saved
  const voice = owner
    ? (rec.notes || []).filter((n) => n.kind === k.voiceKind)
    : (sketch?.shared_notes || []).map((n) => ({ ...n, kind: 'voice', transcript_status: 'done' }))
  const count = (shownText.trim() ? 1 : 0) + voice.length + held.length
  if (!owner && !count) return null

  // Autosave (December 12, 2026): a moment after typing stops, on the x,
  // and when the card goes away (Done, Close). A refusal (the content
  // check) shows here and the text stays, to reword it.
  const autosave = !controlled && !deferred && owner
  const latest = useRef({ draft, saved })
  latest.current = { draft, saved }
  async function save() {
    const t0 = latest.current.draft.trim()
    if (t0 === latest.current.saved.trim()) return true
    setBusy(true)
    setError(null)
    try {
      const t = await k.save(sketchId, t0)
      setSaved(t)
      return true
    } catch (err) {
      const d = err.response?.data?.detail
      setError(typeof d === 'string' ? d : 'Could not save. Try again.')
      return false
    } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!autosave || !open || draft.trim() === saved.trim()) return
    const t = setTimeout(save, 1000)
    return () => clearTimeout(t)
  }, [draft, open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    const { draft: d, saved: sv } = latest.current
    if (autosave && d.trim() !== sv.trim()) k.save(sketchId, d.trim()).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function close() {
    if (autosave && !(await save())) return // refused: stay open
    setError(null)
    setOpen(false)
  }
  function recorded(r) {
    setRecording(false)
    if (!r?.blob?.size) return
    if (deferred) setHeld((h) => [...h, r])
    else rec.upload(k.voiceKind, r)
  }

  // Colours: dark panels or the light sketch page. The text box is the
  // same size as the card's text, placeholder included.
  const c = dark
    ? { card: 'border-sc-border', title: 'text-white', text: 'text-sc-text2', quiet: 'text-sc-text3',
        field: 'sc-field min-h-[7rem] resize-y py-2.5 !text-sm leading-normal placeholder:!text-sm', body: 'text-sm',
        pill: 'border-sc-strong text-white hover:bg-white/5', row: 'border-sc-border', x: 'text-sc-muted hover:text-white' }
    : { card: 'border-ink/10 bg-white', title: 'text-ink', text: 'text-ink/70', quiet: 'text-ink/60',
        field: 'field-input min-h-[7rem] resize-y !text-base leading-normal placeholder:!text-base', body: 'text-base',
        pill: 'border-ink/20 text-ink hover:bg-black/5', row: 'border-ink/10', x: 'text-ink/40 hover:text-ink' }

  // The voice notes: the sketch page lists them with play and edit; the dark
  // panels show their text, with delete.
  const typedEntry = shownText.trim() ? { id: 'typed', kind: 'typed', transcript: shownText } : null
  const entries = (withTyped) => (withTyped && typedEntry) || voice.length > 0 || held.length > 0 ? (
    dark ? (
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {withTyped && typedEntry && (
          <li className={`flex items-start gap-2.5 rounded-xl border-[1.5px] px-3 py-2 ${c.row}`}>
            <Icon name="edit" size={15} className={`mt-0.5 shrink-0 ${c.quiet}`} />
            <span className={`min-w-0 flex-1 text-sm ${c.text}`}>
              <span className={`block text-xs font-semibold ${c.quiet}`}>Typed</span>
              <span className="whitespace-pre-line">{typedEntry.transcript}</span>
            </span>
          </li>
        )}
        {voice.map((n) => (
          <li key={n.id} className={`flex items-start gap-2.5 rounded-xl border-[1.5px] px-3 py-2 ${c.row}`}>
            <Icon name="mic" size={15} className={`mt-0.5 shrink-0 ${c.quiet}`} />
            <span className={`min-w-0 flex-1 text-sm ${c.text}`}>
              <span className={`block text-xs font-semibold ${c.quiet}`}>
                {noteOrigin(n)} · {timeLabel(n.created_at)}{n.duration_s != null ? ` · ${clock(n.duration_s)}` : ''}
              </span>
              {n.transcript_status === 'pending' ? <span className="animate-pulse">Writing it down…</span>
                : n.transcript_status === 'failed' ? 'Could not write this one down. Play it on the sketch page.'
                  : <span className="line-clamp-3">{n.transcript || 'No words were made out.'}</span>}
            </span>
            {owner && (
              <button type="button" onClick={() => setRemoving(n)} aria-label="Delete this recording" className={`${c.quiet} hover:text-white`}>
                <Icon name="delete" size={15} />
              </button>
            )}
          </li>
        ))}
        {held.map((r, i) => (
          <li key={`held-${i}`} className={`flex items-center gap-2.5 rounded-xl border-[1.5px] px-3 py-2 text-sm ${c.row} ${c.text}`}>
            <Icon name="mic" size={15} /> <span className="flex-1">Recorded · {clock(r.seconds)} · saved with your final sketch</span>
            <button type="button" aria-label="Remove this recording" onClick={() => setHeld((h) => h.filter((_, j) => j !== i))}>
              <Icon name="delete" size={15} />
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <ul className="m-0 list-none p-0">
        {withTyped && typedEntry && <NoteRow note={typedEntry} owner={owner} onDelete={setRemoving} onChange={rec.replace} />}
        {voice.map((n) => <NoteRow key={n.id} note={n} owner={owner} onDelete={setRemoving} onChange={rec.replace} />)}
      </ul>
    )
  ) : null

  return (
    <section className={`flex flex-col gap-3 rounded-xl border-[1.5px] p-4 ${c.card}`} aria-label={k.title}>
      <div className="flex items-center gap-2">
        <Icon name={k.icon} size={18} className={c.title} />
        <h3 className={`m-0 flex-1 text-base font-bold ${c.title}`}>{k.title}{count > 0 ? ` (${count})` : ''}</h3>
        <span className={`flex items-center gap-1.5 text-sm ${c.quiet}`}><Icon name={k.badgeIcon} size={14} /> {k.badge}</span>
      </div>

      {!owner ? (
        <>
          {entries(true)}
        </>
      ) : !open ? (
        <>
          <p className={`m-0 text-sm ${c.text}`}>{k.blurb}</p>
          <button type="button" onClick={() => setOpen(true)}
            className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-full border-[1.5px] text-sm font-semibold ${c.pill}`}>
            <Icon name={count && k.edit.startsWith('Edit') ? 'edit' : 'plus'} size={15} /> {count ? k.edit : k.add}
          </button>
        </>
      ) : (
        <>
          <label htmlFor={`${kind}-${sketchId}`} className={`text-sm ${c.text}`}>{k.prompt}</label>
          <div className="relative">
            <textarea id={`${kind}-${sketchId}`} value={text} maxLength={k.limit} rows={4} placeholder={k.placeholder} className={`${c.field} pr-9`}
              onChange={(e) => (controlled ? onChange(e.target.value) : setDraft(e.target.value))} />
            {/* Fold the card: the placeholder's colour. */}
            <button type="button" onClick={close} aria-label={`Close ${k.title}`} title="Close"
              className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full ${c.x}`}>
              <Icon name="close" size={14} />
            </button>
          </div>
          {controlled && text && <span className={`self-end text-sm font-semibold ${c.quiet}`}>{text.length} / {k.limit}</span>}
          <button type="button" onClick={() => setRecording(true)} disabled={rec.saving}
            className={`flex items-center gap-2 self-start text-sm font-semibold ${c.text} disabled:opacity-50`}>
            <Icon name="mic" size={16} /> {k.record}
          </button>
          {rec.saving && <p className={`m-0 animate-pulse text-sm ${c.quiet}`}>Saving the recording…</p>}
          {rec.error && <p className="m-0 text-sm text-accent">{rec.error}</p>}
          {entries(false)}
          {error && <p className="m-0 text-sm text-accent">{error}</p>}
          {deferred && <p className={`m-0 text-sm ${c.quiet}`}>Saved with your final sketch.</p>}
          {autosave && busy && <p className={`m-0 animate-pulse text-sm ${c.quiet}`}>Saving…</p>}
        </>
      )}
      {owner && <p className={`m-0 flex items-center gap-1.5 text-sm ${c.quiet}`}><Icon name={k.badgeIcon} size={13} /> {k.footer}</p>}
      {/* Closed: what is in it, under the footer (December 12, 2026). */}
      {owner && !open && entries(true)}

      {recording && <NoteRecorder kind="voice" onDone={recorded} onClose={() => setRecording(false)} />}
      <ConfirmDialog open={Boolean(removing)} title="Delete this recording?" message="The recording and its text will be deleted."
        confirmLabel="Delete" cancelLabel="Keep it" onConfirm={async () => { const n = removing; setRemoving(null); await rec.remove(n) }}
        onCancel={() => setRemoving(null)} />
    </section>
  )
})

export default JournalCard
