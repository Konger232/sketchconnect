import { useCallback, useEffect, useRef, useState } from 'react'
import Button from './Button'
import Icon from './Icon'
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
 * useSketchNotes holds the recordings; JournalCard.jsx shows them, with
 * the typed text, as the Field Notes and Personal Reflection cards.
 */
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

export function NoteRow({ note, owner, onChange, onDelete, onSaveText }) {
  const [src, setSrc] = useState(null)
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(note.transcript || '')
  const [error, setError] = useState(null)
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
    setError(null)
    try {
      if (onSaveText) await onSaveText(note, text) // the typed note: saved by the card
      else {
        const { data } = await api.patch(`/api/notes/${note.id}`, { transcript: text })
        onChange(data)
      }
      setEditing(false)
    } catch (err) {
      const d = err.response?.data?.detail
      setError(typeof d === 'string' ? d : 'Could not save. Try again.')
    }
  }

  const typed = note.kind === 'typed'
  const voice = note.kind === 'voice' || note.kind === 'reflection' // a voice reflection reads the same
  const recorded = !typed
  const editable = voice || typed // the same edit box: Save and Cancel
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
        {owner && (
          <button type="button" onClick={() => onDelete(note)} aria-label={typed ? 'Delete the typed note' : 'Delete this note'} className="text-ink/50 hover:text-ink">
            <Icon name="delete" size={16} />
          </button>
        )}
      </div>
      {src && (voice
        ? <audio src={src} controls autoPlay className="w-full" />
        : <video src={src} controls autoPlay playsInline className="w-full rounded-md bg-black" />)}
      {editable && (
        voice && note.transcript_status === 'pending' ? <p className="m-0 animate-pulse text-sm text-ink/55">Writing it down…</p>
          : editing ? (
            <div className="flex flex-col gap-2">
              <textarea className="field-input min-h-[96px]" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-2">
                <Button variant="editorialSolid" size="sm" onClick={save}>Save</Button>
                <Button variant="editorial" size="sm" onClick={() => { setText(note.transcript || ''); setError(null); setEditing(false) }}>Cancel</Button>
              </div>
              {error && <p className="m-0 text-sm text-accent">{error}</p>}
            </div>
          ) : (
            <div className="flex items-start gap-2">
              <p className="m-0 flex-1 whitespace-pre-line text-base leading-relaxed text-ink">
                {voice && note.transcript_status === 'failed' ? <span className="text-ink/55">Could not write this one down. Play it, or type it in.</span>
                  : note.transcript || (voice ? <span className="text-ink/55">No words were made out.</span> : '')}
              </p>
              {owner && (
                <button type="button" onClick={() => setEditing(true)} aria-label={typed ? 'Edit the typed note' : 'Edit the text'} className="text-ink/50 hover:text-ink">
                  <Icon name="edit" size={15} />
                </button>
              )}
            </div>
          )
      )}
    </li>
  )
}
