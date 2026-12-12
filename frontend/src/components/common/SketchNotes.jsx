import { useCallback, useEffect, useRef, useState } from 'react'
import Button from './Button'
import ConfirmDialog from './ConfirmDialog'
import Icon from './Icon'
import NoteRecorder from './NoteRecorder'
import { api, isOffline, OFFLINE_MESSAGE } from '../../lib/api'
import { useSketchesVersion } from '../../lib/sketchEvents'
import { trySave } from '../../lib/pendingSaves'
import { dateLabel, timeLabel } from '../../lib/media'

/**
 * Field notes (November 20, 2026): what the sketcher typed and what they
 * recorded, in one list. A voice note is a field note delivered as a
 * recording; the AI writes its text (a clean transcript), which the
 * sketcher can edit. Each note says how it came in: Typed, Recorded, or
 * Recorded · edited.
 *
 * Field notes are about the place: the surroundings, what is happening,
 * what the sketcher saw. They follow the sketch (December 12, 2026): whoever
 * can see it reads the typed notes and the voice notes' text, never the
 * recordings, and the coach reads them. What is personal goes in the
 * Personal Reflection (Reflection.jsx), which only the sketcher sees.
 *
 * useSketchNotes holds the recordings for both places they are made: this
 * section on the SketchDetail page, and the Details tab (DetailsVoiceNotes).
 */
// Clips are set aside (November 18, 2026) while it is decided whether a
// clip belongs with the reference photo instead. Clips already recorded
// still play and can be deleted; turn this on to record new ones.
const CLIPS = false

export const clock = (s) => (s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)
const EXT = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'video/mp4': 'mp4', 'video/webm': 'webm' }

export function useSketchNotes(sketchId) {
  const [notes, setNotes] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const poll = useRef(null)

  const load = useCallback(() => (sketchId ? api.get(`/api/sketches/${sketchId}/notes`)
    .then(({ data }) => { setNotes(data.notes || []) })
    .catch(() => setNotes((prev) => prev ?? [])) : Promise.resolve()), [sketchId])
  const version = useSketchesVersion()
  useEffect(() => { load() }, [load, version])

  // While a voice note is being written down, look again every few seconds.
  useEffect(() => {
    clearTimeout(poll.current)
    if (notes?.some((n) => n.transcript_status === 'pending')) poll.current = setTimeout(load, 4000)
    return () => clearTimeout(poll.current)
  }, [notes, load])

  // A recording cannot be made again, so with no connection it is kept
  // and sent on Done or when the connection returns (November 29, 2026).
  async function upload(kind, { blob, type, seconds }) {
    if (!blob.size) return
    setSaving(true)
    setError(null)
    const send = async () => {
      const form = new FormData()
      form.append('kind', kind)
      form.append('duration_s', String(seconds))
      form.append('file', blob, `${kind}.${EXT[type] || 'bin'}`)
      const { data } = await api.post(`/api/sketches/${sketchId}/notes`, form)
      setNotes((list) => [...(list || []), data])
      setError(null)
    }
    try {
      await trySave(sketchId, `note:${Date.now()}`, send)
    } catch (err) {
      setError(isOffline(err)
        ? OFFLINE_MESSAGE
        : err.response?.data?.detail || 'Could not save the recording. Try again.')
    } finally { setSaving(false) }
  }

  async function remove(note) {
    await api.delete(`/api/notes/${note.id}`)
    setNotes((list) => list.filter((x) => x.id !== note.id))
  }

  const replace = (d) => setNotes((list) => list.map((x) => (x.id === d.id ? d : x)))
  return { notes, saving, error, upload, remove, replace }
}

/** A sketch's share switch (feedback_shared), saved at once.
 *  Returns [shared, setShared]. */
export function useShareSwitch(sketchId, field, initial, onSaved) {
  const [shared, setShared] = useState(Boolean(initial))
  useEffect(() => { setShared(Boolean(initial)) }, [initial])
  async function save(on) {
    setShared(on)
    try {
      const { data } = await api.put(`/api/sketches/${sketchId}`, { [field]: on })
      setShared(Boolean(data[field]))
      onSaved?.(Boolean(data[field]))
    } catch { setShared(!on) }
  }
  return [shared, save]
}

/** How a note came in. */
export function noteOrigin(note) {
  if (note.kind === 'typed') return 'Typed'
  if (note.kind === 'clip') return 'Clip'
  return note.edited ? 'Recorded · edited' : 'Recorded'
}

export function NoteRow({ note, owner, onChange, onDelete }) {
  const [src, setSrc] = useState(null)
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(note.transcript || '')
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])
  useEffect(() => { if (!editing) setText(note.transcript || '') }, [note.transcript, editing])

  // The recording comes only to its owner, with the sign-in, so it's fetched
  // and played from memory.
  async function play() {
    setLoading(true)
    try {
      const { data } = await api.get(`/api/notes/${note.id}/file`, { responseType: 'blob' })
      setSrc(URL.createObjectURL(data))
    } finally { setLoading(false) }
  }
  async function save() {
    const { data } = await api.patch(`/api/notes/${note.id}`, { transcript: text })
    onChange(data)
    setEditing(false)
  }

  const typed = note.kind === 'typed'
  const voice = note.kind === 'voice' || note.kind === 'reflection' // a voice reflection reads the same
  const recorded = !typed
  return (
    <li className="flex flex-col gap-2 border-b border-[var(--ed-row-rule)] py-3 last:border-0">
      <div className="flex items-center gap-2.5">
        <Icon name={typed ? 'edit' : voice ? 'mic' : 'video'} size={16} className="shrink-0 text-ink/70" />
        <span className="flex-1 text-xs text-ink/70">
          <span className="font-semibold text-ink">{noteOrigin(note)}</span>
          {note.created_at && ` · ${dateLabel(note.created_at)} ${timeLabel(note.created_at)}`}
          {recorded && note.duration_s != null ? ` · ${clock(note.duration_s)}` : ''}
        </span>
        {owner && recorded && !src && (
          <button type="button" onClick={play} disabled={loading} className="text-sm font-semibold underline disabled:opacity-50">
            {loading ? 'Loading…' : 'Play'}
          </button>
        )}
        {owner && recorded && (
          <button type="button" onClick={() => onDelete(note)} aria-label="Delete this note" className="text-ink/50 hover:text-ink">
            <Icon name="delete" size={16} />
          </button>
        )}
      </div>
      {src && (voice
        ? <audio src={src} controls autoPlay className="w-full" />
        : <video src={src} controls autoPlay playsInline className="w-full rounded-md bg-black" />)}
      {typed && <p className="m-0 whitespace-pre-line text-base leading-relaxed text-ink">{note.transcript}</p>}
      {voice && (
        note.transcript_status === 'pending' ? <p className="m-0 animate-pulse text-sm text-ink/55">Writing it down…</p>
          : editing ? (
            <div className="flex flex-col gap-2">
              <textarea className="field-input min-h-[96px]" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-2">
                <Button variant="editorialSolid" size="sm" onClick={save}>Save</Button>
                <Button variant="editorial" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2">
              <p className="m-0 flex-1 whitespace-pre-line text-base leading-relaxed text-ink">
                {note.transcript_status === 'failed' ? <span className="text-ink/55">Could not write this one down. Play it, or type it in.</span>
                  : note.transcript || <span className="text-ink/55">No words were made out.</span>}
              </p>
              {owner && (
                <button type="button" onClick={() => setEditing(true)} aria-label="Edit the text" className="text-ink/50 hover:text-ink">
                  <Icon name="edit" size={15} />
                </button>
              )}
            </div>
          )
      )}
    </li>
  )
}

/**
 * The Field Notes card on the SketchDetail page (December 12, 2026), shaped
 * like the Personal Reflection card beside it: collapsed until opened.
 *   sketch   the sketch (field_notes, captured_at; for others,
 *            shared_notes: the voice notes' text)
 *   owner    the sketcher themselves: can type, record, edit, delete
 * Others see the notes read-only, and nothing when there are none.
 */
const FIELD_PROMPT = 'What is interesting about this place?'
const FIELD_PLACEHOLDER = 'Describe the surroundings, atmosphere or interesting details…'
const FIELD_LIMIT = 500 // as in Capture's Journal

export default function SketchNotes({ sketch, owner }) {
  const rec = useSketchNotes(owner ? sketch.id : null)
  const [saved, setSaved] = useState(sketch.field_notes || '')
  const [text, setText] = useState(sketch.field_notes || '')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [recording, setRecording] = useState(null) // 'voice' | 'clip'
  const [removing, setRemoving] = useState(null)
  useEffect(() => { setSaved(sketch.field_notes || ''); if (!open) setText(sketch.field_notes || '') }, [sketch.field_notes]) // eslint-disable-line react-hooks/exhaustive-deps

  // Voice reflections are the Personal Reflection's, never field notes.
  const voice = owner
    ? (rec.notes || []).filter((n) => n.kind !== 'reflection')
    : (sketch.shared_notes || []).map((n) => ({ ...n, kind: 'voice', transcript_status: 'done' }))
  const typed = saved.trim()
  if (!owner && !typed && !voice.length) return null

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const { data } = await api.put(`/api/sketches/${sketch.id}`, { field_notes: text.trim() })
      setSaved(data.field_notes || '')
      setText(data.field_notes || '')
      setOpen(false)
    } catch (err) {
      const d = err.response?.data?.detail
      setError(typeof d === 'string' ? d : 'Could not save your notes. Try again.')
    } finally { setBusy(false) }
  }

  async function confirmRemove() {
    const n = removing
    setRemoving(null)
    await rec.remove(n)
  }

  const voiceList = voice.length > 0 && (
    <ul className="m-0 list-none p-0">
      {voice.map((n) => <NoteRow key={n.id} note={n} owner={owner} onDelete={setRemoving} onChange={rec.replace} />)}
    </ul>
  )

  return (
    <section className="flex flex-col gap-3 rounded-xl border-[1.5px] border-ink/10 bg-white p-4" aria-label="Field Notes">
      <div className="flex items-center gap-2">
        <Icon name="location-outline" size={18} className="text-ink" />
        <h3 className="m-0 flex-1 text-base font-bold text-ink">Field Notes</h3>
        <span className="flex items-center gap-1.5 text-sm text-ink/60"><Icon name="globe" size={14} /> Shared</span>
      </div>

      {!owner ? (
        <>
          {typed && <p className="m-0 whitespace-pre-line text-base leading-relaxed text-ink">{saved}</p>}
          {voiceList}
        </>
      ) : !open ? (
        <>
          {typed
            ? <p className="m-0 line-clamp-3 whitespace-pre-line text-base leading-relaxed text-ink/70">{saved}</p>
            : <p className="m-0 text-sm text-ink/70">{FIELD_PROMPT}</p>}
          {voice.length > 0 && (
            <p className="m-0 text-sm text-ink/60">{voice.length === 1 ? 'One voice note.' : `${voice.length} voice notes.`}</p>
          )}
          <button type="button" onClick={() => setOpen(true)}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-ink/20 text-sm font-semibold text-ink hover:bg-black/5">
            {typed || voice.length ? <><Icon name="edit" size={15} /> Edit field notes</> : <><Icon name="plus" size={15} /> Add field notes</>}
          </button>
        </>
      ) : (
        <>
          <label htmlFor={`field-notes-${sketch.id}`} className="text-sm text-ink/70">{FIELD_PROMPT}</label>
          <textarea id={`field-notes-${sketch.id}`} value={text} maxLength={FIELD_LIMIT} rows={4}
            onChange={(e) => setText(e.target.value)} placeholder={FIELD_PLACEHOLDER}
            className="field-input min-h-[7rem] resize-y leading-normal" />
          <div className="flex flex-wrap gap-4">
            <button type="button" onClick={() => setRecording('voice')} disabled={rec.saving}
              className="flex items-center gap-2 text-sm font-semibold text-ink/70 disabled:opacity-50">
              <Icon name="mic" size={16} /> Record note
            </button>
            {CLIPS && (
              <button type="button" onClick={() => setRecording('clip')} disabled={rec.saving}
                className="flex items-center gap-2 text-sm font-semibold text-ink/70 disabled:opacity-50">
                <Icon name="video" size={16} /> Clip
              </button>
            )}
          </div>
          {rec.saving && <p className="m-0 animate-pulse text-sm text-ink/60">Saving the recording…</p>}
          {rec.error && <p className="m-0 text-sm text-accent">{rec.error}</p>}
          {voiceList}
          {error && <p className="m-0 text-sm text-accent">{error}</p>}
          <div className="flex gap-2">
            <Button variant="editorialSolid" size="sm" onClick={save} disabled={busy || text === saved}>{busy ? 'Saving…' : 'Save'}</Button>
            <Button variant="editorial" size="sm" onClick={() => { setText(saved); setError(null); setOpen(false) }}>Close</Button>
          </div>
        </>
      )}
      {owner && <p className="m-0 flex items-center gap-1.5 text-sm text-ink/60"><Icon name="globe" size={13} /> Shared when the sketch is published.</p>}

      {recording && <NoteRecorder kind={recording} onDone={(r) => { const k = recording; setRecording(null); rec.upload(k, r) }} onClose={() => setRecording(null)} />}
      <ConfirmDialog open={Boolean(removing)} title="Delete this note?"
        message={removing?.kind === 'clip' ? 'The clip will be deleted.' : 'The recording and its text will be deleted.'}
        confirmLabel="Delete" cancelLabel="Keep it" onConfirm={confirmRemove} onCancel={() => setRemoving(null)} />
    </section>
  )
}

/**
 * The recorded notes in Capture's Journal (dark panel), written down by the
 * AI: field notes (kind 'voice'), or voice reflections (kind 'reflection',
 * Reflection.jsx). The microphone sits on the label; it starts a recording
 * here through recordRequest (a counter).
 */
export function DetailsVoiceNotes({ sketchId, recordRequest = 0, kind = 'voice' }) {
  const rec = useSketchNotes(sketchId)
  const [recording, setRecording] = useState(false)
  const [removing, setRemoving] = useState(null)
  const voice = (rec.notes || []).filter((n) => n.kind === kind)
  const firstRequest = useRef(recordRequest)
  useEffect(() => {
    if (recordRequest !== firstRequest.current && sketchId) setRecording(true)
  }, [recordRequest, sketchId])

  return (
    <div className="flex flex-col gap-2">
      {rec.saving && <span className="animate-pulse text-sm text-sc-text3">Saving the recording…</span>}
      {rec.error && <p className="m-0 text-sm text-accent">{rec.error}</p>}
      {voice.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {voice.map((n) => (
            <li key={n.id} className="flex items-start gap-2.5 rounded-xl border-[1.5px] border-sc-border px-3 py-2">
              <Icon name="mic" size={15} className="mt-0.5 shrink-0 text-sc-text3" />
              <span className="min-w-0 flex-1 text-sm text-sc-text2">
                <span className="block text-xs font-semibold text-sc-text3">
                  {noteOrigin(n)} · {timeLabel(n.created_at)}{n.duration_s != null ? ` · ${clock(n.duration_s)}` : ''}
                </span>
                {n.transcript_status === 'pending' ? <span className="animate-pulse">Writing it down…</span>
                  : n.transcript_status === 'failed' ? 'Could not write this one down. Play it on the sketch page.'
                    : <span className="line-clamp-3">{n.transcript || 'No words were made out.'}</span>}
              </span>
              <button type="button" onClick={() => setRemoving(n)} aria-label="Delete this voice note" className="text-sc-text3 hover:text-white">
                <Icon name="delete" size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {recording && <NoteRecorder kind="voice" onDone={(r) => { setRecording(false); rec.upload(kind, r) }} onClose={() => setRecording(false)} />}
      <ConfirmDialog open={Boolean(removing)} title="Delete this voice note?" message="The recording and its text will be deleted."
        confirmLabel="Delete" cancelLabel="Keep it" onConfirm={async () => { const n = removing; setRemoving(null); await rec.remove(n) }}
        onCancel={() => setRemoving(null)} />
    </div>
  )
}
