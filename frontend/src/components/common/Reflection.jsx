import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import Button from './Button'
import ConfirmDialog from './ConfirmDialog'
import Icon from './Icon'
import NoteRecorder from './NoteRecorder'
import { api } from '../../lib/api'
import { DetailsVoiceNotes, NoteRow, clock, useSketchNotes } from './SketchNotes'

/**
 * Personal Reflection (December 12, 2026): what the sketcher wants to
 * remember about the experience, after observing, interpreting and
 * sketching. Typed (sketches.reflection) or recorded (voice notes of kind
 * 'reflection', written down by the AI like field notes).
 *
 * Only for a sketch with its final; always private to its owner (the
 * backend serves it only to them, never to the coach). Collapsed until the
 * sketcher opens it. Never required.
 *
 *   sketchId   the sketch
 *   dark       Capture's Journal and the Upload sketch window (dark panels);
 *              else the sketch page (light)
 *   deferred   Upload sketch, while the final is not uploaded yet: the text
 *              and recordings are held, and sent by ref.flush() once the
 *              final is in (the backend refuses a reflection before that)
 */
const PROMPT = 'What would you like to remember about this experience?'
const PLACEHOLDER = 'A memory, a feeling, a discovery or something meaningful about this experience…'
const LIMIT = 2000
const EXT = { 'audio/mp4': 'm4a', 'audio/webm': 'webm' }

const Reflection = forwardRef(function Reflection({ sketchId, dark = false, deferred = false }, ref) {
  const [saved, setSaved] = useState('') // the text as stored
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [recordRequest, setRecordRequest] = useState(0) // dark: DetailsVoiceNotes records
  const [recording, setRecording] = useState(false) // light, and deferred
  const [held, setHeld] = useState([]) // deferred: recordings to send after the final
  const [removing, setRemoving] = useState(null)
  const rec = useSketchNotes(!deferred && !dark ? sketchId : null) // light list
  const voice = (rec.notes || []).filter((n) => n.kind === 'reflection')

  useEffect(() => {
    if (deferred || !sketchId) return
    api.get(`/api/sketches/${sketchId}/reflection`)
      .then(({ data }) => { setSaved(data.text || ''); setText(data.text || '') })
      .catch(() => {})
  }, [sketchId, deferred])

  // Upload sketch calls this after the final is saved. Throws on a refusal
  // (the content check), so the window can stay open and say why.
  useImperativeHandle(ref, () => ({
    async flush() {
      const t = text.trim()
      if (t) await api.put(`/api/sketches/${sketchId}/reflection`, { text: t })
      for (const r of held) {
        const form = new FormData()
        form.append('kind', 'reflection')
        form.append('duration_s', String(r.seconds))
        form.append('file', r.blob, `reflection.${EXT[r.type] || 'bin'}`)
        await api.post(`/api/sketches/${sketchId}/notes`, form)
      }
      setHeld([])
    },
  }), [text, held, sketchId])

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const { data } = await api.put(`/api/sketches/${sketchId}/reflection`, { text })
      setSaved(data.text || '')
      setText(data.text || '')
      setOpen(false)
    } catch (err) {
      const d = err.response?.data?.detail
      setError(typeof d === 'string' ? d : 'Could not save your reflection. Try again.')
    } finally { setBusy(false) }
  }

  function startRecording() {
    if (dark && !deferred) setRecordRequest((n) => n + 1)
    else setRecording(true)
  }

  // Colours: Capture's dark panels, or the sketch page's light one.
  const c = dark
    ? { card: 'border-sc-border', title: 'text-white', text: 'text-sc-text2', quiet: 'text-sc-text3', field: 'sc-field min-h-[7rem] resize-y py-2.5 leading-normal', pill: 'border-sc-strong text-white hover:bg-white/5' }
    : { card: 'border-ink/10 bg-white', title: 'text-ink', text: 'text-ink/70', quiet: 'text-ink/60', field: 'field-input min-h-[7rem] resize-y leading-normal', pill: 'border-ink/20 text-ink hover:bg-black/5' }
  const has = Boolean(saved.trim()) || held.length > 0 || voice.length > 0

  return (
    <section className={`flex flex-col gap-3 rounded-xl border-[1.5px] p-4 ${c.card}`} aria-label="Personal Reflection">
      <div className="flex items-center gap-2">
        <Icon name="book" size={18} className={c.title} />
        <h3 className={`m-0 flex-1 text-base font-bold ${c.title}`}>Personal Reflection</h3>
        <span className={`flex items-center gap-1.5 text-sm ${c.quiet}`}><Icon name="lock" size={14} /> Private</span>
      </div>

      {!open ? (
        <>
          {saved.trim()
            ? <p className={`m-0 line-clamp-3 whitespace-pre-line text-base leading-relaxed ${c.text}`}>{saved}</p>
            : <p className={`m-0 text-sm ${c.text}`}>Every sketch holds a story. What would you like to remember?</p>}
          {!dark && voice.length > 0 && !saved.trim() && (
            <p className={`m-0 text-sm ${c.quiet}`}>{voice.length === 1 ? 'One voice reflection.' : `${voice.length} voice reflections.`}</p>
          )}
          <button type="button" onClick={() => setOpen(true)}
            className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-full border-[1.5px] text-sm font-semibold ${c.pill}`}>
            {has ? <><Icon name="edit" size={15} /> Edit reflection</> : <><Icon name="plus" size={15} /> Add reflection</>}
          </button>
        </>
      ) : (
        <>
          <label htmlFor={`reflection-${sketchId}`} className={`text-sm ${c.text}`}>{PROMPT}</label>
          <textarea id={`reflection-${sketchId}`} value={text} maxLength={LIMIT} rows={4}
            onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER} className={c.field} />
          <button type="button" onClick={startRecording} disabled={rec.saving}
            className={`flex items-center gap-2 self-start text-sm font-semibold ${c.text} disabled:opacity-50`}>
            <Icon name="mic" size={16} /> Record reflection
          </button>

          {/* The voice reflections. */}
          {dark && !deferred && <DetailsVoiceNotes sketchId={sketchId} kind="reflection" recordRequest={recordRequest} />}
          {!dark && !deferred && (
            <>
              {rec.saving && <p className="m-0 animate-pulse text-sm text-ink/60">Saving the recording…</p>}
              {rec.error && <p className="m-0 text-sm text-accent">{rec.error}</p>}
              {voice.length > 0 && (
                <ul className="m-0 list-none p-0">
                  {voice.map((n) => <NoteRow key={n.id} note={n} owner onDelete={setRemoving} onChange={rec.replace} />)}
                </ul>
              )}
            </>
          )}
          {deferred && held.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {held.map((r, i) => (
                <li key={i} className={`flex items-center gap-2.5 rounded-xl border-[1.5px] px-3 py-2 text-sm ${c.card} ${c.text}`}>
                  <Icon name="mic" size={15} /> <span className="flex-1">Voice reflection · {clock(r.seconds)} · saved with your final sketch</span>
                  <button type="button" aria-label="Remove this recording" onClick={() => setHeld((h) => h.filter((_, j) => j !== i))}>
                    <Icon name="delete" size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {error && <p className="m-0 text-sm text-accent">{error}</p>}
          {!deferred && (
            <div className="flex gap-2">
              <Button variant={dark ? 'action' : 'editorialSolid'} size="sm" onClick={save} disabled={busy || text === saved}>{busy ? 'Saving…' : 'Save'}</Button>
              <Button variant={dark ? 'quietOnDark' : 'editorial'} size="sm" onClick={() => { setText(saved); setError(null); setOpen(false) }}>Close</Button>
            </div>
          )}
          {deferred && <p className={`m-0 text-sm ${c.quiet}`}>Saved with your final sketch.</p>}
        </>
      )}
      <p className={`m-0 flex items-center gap-1.5 text-sm ${c.quiet}`}><Icon name="lock" size={13} /> Only visible to you.</p>

      {recording && (
        <NoteRecorder kind="voice" onClose={() => setRecording(false)}
          onDone={(r) => { setRecording(false); if (deferred) { if (r.blob?.size) setHeld((h) => [...h, r]) } else rec.upload('reflection', r) }} />
      )}
      <ConfirmDialog open={Boolean(removing)} title="Delete this voice reflection?" message="The recording and its text will be deleted."
        confirmLabel="Delete" cancelLabel="Keep it" onConfirm={async () => { const n = removing; setRemoving(null); await rec.remove(n) }}
        onCancel={() => setRemoving(null)} />
    </section>
  )
})

export default Reflection
