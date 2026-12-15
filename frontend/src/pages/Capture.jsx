import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import Button from '../components/common/Button'
import Icon from '../components/common/Icon'
import ConfirmDialog from '../components/common/ConfirmDialog'
import { useAuth } from '../components/common/AuthContext'
import SketchModal from '../components/common/SketchModal'
import PhotoDropzone from '../components/common/PhotoDropzone'
import ToolRow from '../components/analysis/ToolRow'
import ImagePanel from '../components/analysis/ImagePanel'
import Fade from '../components/analysis/Fade'
import { DEFAULT_MARK_COLOR, DEFAULT_MARK_SIZE, MARK_COLORS, MarkRail, MarksLayer, useMarkDrawing } from '../components/analysis/Marks'
import { useCropFrame } from '../components/analysis/useCropFrame'
import { useColorTool, useValueTool } from '../components/analysis/useStudyTools'
import StageStrip from '../components/analysis/StageStrip'
import Dock from '../components/common/Dock'
import UploadSketchModal from '../components/common/UploadSketchModal'
import RuleOfThirdsGrid from '../components/analysis/RuleOfThirdsGrid'
import ValuePanel from '../components/analysis/ValuePanel'
import ColorPanel from '../components/analysis/ColorPanel'
import MediaPicker from '../components/analysis/MediaPicker'
import AIGuidance from '../components/analysis/AIGuidance'
import ShapeOutlineOverlay from '../components/analysis/ShapeOutlineOverlay'
import SketchDetailsForm from '../components/analysis/SketchDetailsForm'
import { useSketchDetails } from '../components/analysis/useSketchDetails'
import { api, isOffline, OFFLINE_MESSAGE, saveErrorMessage } from '../lib/api'
import { flushPending } from '../lib/pendingSaves'
import { notifySketchesChanged } from '../lib/sketchEvents'
import { shrinkPhoto } from '../lib/shrinkPhoto'
import { previewUrl } from '../lib/previewUrl'
import useWakeLock from '../lib/useWakeLock'

/**
 * Capture (design doc, items 56 and 57): every tool at once, in a row,
 * instead of New Sketch's steps. Everything saves as the sketcher works;
 * Done starts the plan read in the background and opens the sketch, so
 * there is nothing to wait for. It replaced New Sketch and Edit Sketch
 * (November 27, 2026).
 *
 * A saved sketch opens here too (/sketches/:sketchId/edit): its photo,
 * crop, strokes and media come back. Changing the photo, crop or strokes
 * asks first, as the plan is read again. Once the final sketch is in, the
 * plan is locked: only Journal (the details) and Tips stay open.
 */

// A photo created this recently counts as just taken with the camera: the
// phone's position goes with it, since iPhone's camera drops the GPS
// (item 52). Older photos are from the library and keep their own.
const JUST_TAKEN_MS = 2 * 60 * 1000
// How often Tips checks whether the plan read is done.
const POLL_MS = 3000
// Locked once the final sketch is in: the plan the sketch was drawn from.
const PLAN_TOOLS = ['upload', 'crop', 'outline', 'color', 'value']

function resolveUrl(url) {
  return url && !url.startsWith('http') ? `${api.defaults.baseURL}${url}` : url
}

// A tool's instruction, always in the same place: over the photo, at the
// top. The right panel holds only what a tool needs beyond that.
const STAGE_HINTS = {
  upload: 'Tap the camera to use another photo.',
  crop: 'Drag corners to crop. Pinch to zoom.',
  outline: 'Mark what catches your eye',
}

// The one-line nudges toward the tools (December 3, 2026), each shown once
// per device (localStorage), for a first-time sketcher.
const NUDGES = {
  outline: 'Next, try Outline: circle what caught your eye.',
  value: 'Curious about the light? Value shows the darks and lights.',
  tips: 'Tips has ideas whenever you want them.',
}
const NUDGES_SEEN = 'sc.nudges.seen'

// The tools whose panel needs room on a phone: picking one opens the dock.
const DOCK_TOOLS = new Set(['color', 'value', 'tips', 'details'])

const TOOLS = [
  { key: 'upload', label: 'Capture the scene', short: 'Photo', icon: 'capture' },
  { key: 'crop', label: 'Crop', icon: 'crop' },
  { key: 'outline', label: 'Explore', icon: 'pointer' }, // was Outline (December 12, 2026)
  { key: 'color', label: 'Color', icon: 'palette' },
  { key: 'value', label: 'Value Study', short: 'Value', icon: 'value-tiles' },
  { key: 'tips', label: 'Tips', icon: 'sparkle' },
  // Details and everything else: the title, location, notes, media, sharing.
  { key: 'details', label: 'Journal' },
]

const MARK_COLOR_KEY = 'sc.outlineColor'

// The phone's position now, or null when it can't be had within 10 seconds.
function devicePosition() {
  if (!navigator.geolocation) return Promise.resolve(null)
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  })
}

export default function Capture() {
  const navigate = useNavigate()
  const routerLocation = useLocation()
  const backgroundLocation = routerLocation.state?.backgroundLocation
  // Capture from an event page (item 49): sent with the photo.
  const captureEvent = routerLocation.state?.event || null
  // A saved sketch, opened from its page (Edit; Edit plan and Edit details
  // before December 3, 2026).
  const { sketchId: openId } = useParams()
  const editing = Boolean(openId)

  const [tool, setTool] = useState('upload')
  // Phone: the Dock under the photo. Folded, the photo fills
  // the screen for sketching; the tools that need room open it, the ones
  // used on the photo (Crop, Outline) fold it (December 3, 2026).
  const [dockOpen, setDockOpen] = useState(false)
  function pickTool(key) {
    setTool(key)
    setDockOpen(DOCK_TOOLS.has(key))
  }
  // Tools opened so far. The others show a dot, to invite exploring before
  // Done (November 26, 2026).
  const [opened, setOpened] = useState(() => new Set(['upload']))
  useEffect(() => { setOpened((s) => (s.has(tool) ? s : new Set([...s, tool]))) }, [tool])
  const [sketch, setSketch] = useState(null)
  useWakeLock() // the screen stays on while Capture is open (item 58)
  const sketchId = sketch?.id || null
  const locked = Boolean(sketch?.final_sketch_url)
  // Editing a plan that was read: the first change to the strokes or the
  // crop asks first, as the tips are read again. After Yes, no more asking.
  const [planChangeOk, setPlanChangeOk] = useState(false)
  const guardPlan = editing && Boolean(sketch?.plan_read) && !planChangeOk
  const details = useSketchDetails({ sketchId, sketch, setSketch, enabled: Boolean(sketchId) })

  // ===== CROP AND OUTLINE =====
  // Both work on the photo already on the device (preview), so they can
  // start while it uploads. Strokes are drawn on the cropped frame.
  const [preview, setPreview] = useState(null)
  const crop = useCropFrame({ active: tool === 'crop', layoutKey: preview })
  const svgRef = useRef(null)
  const [markTool, setMarkTool] = useState('pen')
  const [markSize, setMarkSize] = useState(DEFAULT_MARK_SIZE)
  // One colour for every stroke: picking another redraws them all.
  // The outline color the sketcher last picked, kept on this device.
  const [markColor, setMarkColor] = useState(() => {
    try {
      const saved = localStorage.getItem(MARK_COLOR_KEY)
      return MARK_COLORS.some((c) => c.key === saved) ? saved : DEFAULT_MARK_COLOR
    } catch { return DEFAULT_MARK_COLOR }
  })
  const drawing = useMarkDrawing(svgRef, { enabled: tool === 'outline', tool: markTool, size: markSize, color: markColor })
  const markTools = {
    tool: markTool, onToolChange: setMarkTool,
    size: markSize, onSizeChange: setMarkSize,
    color: markColor, onColorChange: (key) => {
      setMarkColor(key); drawing.recolor(key)
      try { localStorage.setItem(MARK_COLOR_KEY, key) } catch { /* private mode: the choice lasts this visit */ }
    },
    count: drawing.count, canUndo: drawing.canUndo, onUndo: drawing.undo,
  }

  // Changing the crop after strokes are drawn asks first (item 57): the
  // strokes sit on the frame, so they are cleared. The first change asks;
  // after Yes, the crop moves freely until a stroke is drawn again.
  const [confirmingCrop, setConfirmingCrop] = useState(false)
  function guarded(handler) {
    return (...args) => {
      if (drawing.count > 0 || guardPlan) {
        args[args.length - 1]?.stopPropagation?.()
        setConfirmingCrop(true)
        return
      }
      handler(...args)
    }
  }
  const cropHandlers = {
    ...crop.stageHandlers,
    onPointerDown: guarded(crop.stageHandlers.onPointerDown),
    onWheel: (e) => (drawing.count > 0 || guardPlan ? (e.preventDefault(), setConfirmingCrop(true)) : crop.stageHandlers.onWheel(e)),
  }
  // Strokes, on a plan that was read: the first change asks.
  const [confirmingStrokes, setConfirmingStrokes] = useState(false)
  const askStrokes = (e) => { e?.stopPropagation?.(); setConfirmingStrokes(true) }
  const outlineHandlers = guardPlan ? { ...drawing.handlers, onPointerDown: askStrokes } : drawing.handlers
  if (guardPlan) markTools.onUndo = askStrokes
  const cornerHandlers = { ...crop.cornerHandlers, down: guarded(crop.cornerHandlers.down) }

  // ===== UPLOAD =====
  // One button: the phone offers Take Photo or Photo Library, a computer
  // opens its file picker. The photo uploads as soon as it is picked; no
  // Use photo, no Retake (tapping Upload again replaces it).
  const inputRef = useRef(null)
  const pickRef = useRef(0) // the latest pick; a slow earlier one is dropped
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)
  const [confirmingReplace, setConfirmingReplace] = useState(false)

  function pickPhoto() {
    if (sketchId) setConfirmingReplace(true)
    else inputRef.current?.click()
  }

  // The picker opens at once, inside the tap (a browser opens it only
  // then). Nothing changes until a new photo is picked and saved: closing
  // the picker keeps the sketch as it was (QA CAP-09, November 27, 2026).
  // A saved sketch keeps its details, so its photo is swapped in place.
  // A new one is replaced by a new sketch, and the old one is deleted only
  // once the new one exists.
  function replacePhoto() {
    setConfirmingReplace(false)
    inputRef.current?.click()
  }

  // A new photo: no crop, no strokes, nothing read.
  function startOver() {
    savedMarksRef.current = '[]'
    savedMediaRef.current = null // a new sketch saves the picks again
    readKeyRef.current = null
    setFramed(null)
    crop.reset()
    drawing.clear()
  }

  // A picked photo that could not go up for lack of connection: kept, and
  // sent on Done or when the connection returns (November 29, 2026). On a
  // phone, a photo taken in the app is often not in the photo library, so
  // picking it again is not always possible.
  const [pendingPhoto, setPendingPhoto] = useState(null)

  async function handleFile(e) {
    const picked = e.target.files?.[0]
    e.target.value = '' // the same file can be picked again
    if (!picked) return
    const pick = ++pickRef.current
    setError(null)
    setPendingPhoto(null)
    const justTaken = Date.now() - picked.lastModified < JUST_TAKEN_MS
    // Asked now, while the photo is prepared. Library photos never ask.
    const position = justTaken ? devicePosition() : null
    let f, url
    try {
      // A photo just taken goes up at 2400 px (November 19, 2026). Library
      // photos go as they are: their location is read from the file.
      f = justTaken ? await shrinkPhoto(picked) : picked
      if (pick !== pickRef.current) return
      url = await previewUrl(f)
    } catch {
      if (pick === pickRef.current) setError('Could not read this photo. Try another one.')
      return
    }
    if (pick !== pickRef.current) return URL.revokeObjectURL(url)
    // Replacing: the old photo, crop and strokes stay on screen until the
    // new photo is saved, and stay for good if it fails (QA, November 27,
    // 2026). A first photo shows at once.
    const job = { pick, f, url, justTaken, position, replacing: sketchId, editing }
    if (!job.replacing) showPhoto(job)
    await sendPhoto(job)
  }

  function showPhoto(job) {
    if (job.replacing) startOver()
    setPreview((old) => { if (old && old !== job.url) URL.revokeObjectURL(old); return job.url })
    // A new photo opens in Crop: the rule-of-thirds grid is on it at once,
    // and framing the subject is usually the first move (user test,
    // December 3, 2026). Crop works while the photo uploads.
    pickTool('crop')
  }

  // Returns the saved sketch's id, or null when the photo did not go up.
  async function sendPhoto(job) {
    if (!navigator.onLine) {
      if (job.pick === pickRef.current) { setPendingPhoto(job); setError(OFFLINE_MESSAGE) }
      return null
    }
    setUploading(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('image', job.f)
      if (job.editing) {
        const { data } = await api.post(`/api/sketches/${job.replacing}/photo`, form)
        if (job.pick !== pickRef.current) return null
        setPendingPhoto(null)
        showPhoto(job)
        setSketch((prev) => ({ ...prev, ...data, plan_read: null, focal_suggestions: [] }))
        return job.replacing
      }
      if (captureEvent?.id) form.append('event_id', captureEvent.id)
      if (job.justTaken) {
        form.append('camera', 'true')
        if (job.pos === undefined) job.pos = await Promise.race([job.position, new Promise((r) => setTimeout(() => r(null), 4000))])
        if (job.pos) {
          form.append('device_lat', String(job.pos.lat))
          form.append('device_lon', String(job.pos.lon))
        }
      }
      const { data } = await api.post('/api/sketches', form)
      if (job.replacing) api.delete(`/api/sketches/${job.replacing}`).catch(() => { /* best effort */ })
      if (job.pick !== pickRef.current) return null
      setPendingPhoto(null)
      if (job.replacing) showPhoto(job)
      setSketch({ ...data, is_owner: true })
      return data.id
    } catch (err) {
      if (job.pick !== pickRef.current) return null
      if (isOffline(err)) {
        setPendingPhoto(job)
        setError(OFFLINE_MESSAGE)
      } else {
        setPendingPhoto(null)
        if (job.replacing) URL.revokeObjectURL(job.url)
        setError(err.response?.data?.detail || 'Could not save this photo.')
      }
      return null
    } finally {
      if (job.pick === pickRef.current) setUploading(false)
    }
  }

  // The place name comes a few seconds after the upload: while Details is
  // open, check for it every 2 seconds, five times at most.
  const needsPlace = Boolean(tool === 'details' && sketch?.location && !sketch.location.label)
  useEffect(() => {
    if (!needsPlace) return
    let tries = 0
    const t = setInterval(() => {
      if (++tries > 5) return clearInterval(t)
      api.get(`/api/sketches/${sketchId}`).then(({ data }) => {
        if (data.location?.label) setSketch((prev) => ({ ...prev, location: data.location }))
      }).catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [needsPlace, sketchId])

  // ===== DETAILS: WHAT YOU DRAW WITH =====
  // Pre-filled from the last sketch. Sent with the plan read, which keeps them.
  // A saved sketch keeps its own (or none), so its plan reads the same.
  const [media, setMedia] = useState([])
  useEffect(() => {
    if (openId) return
    api.get('/api/sketch-media/last').then(({ data }) => {
      if (data?.media?.length) setMedia((cur) => (cur.length ? cur : data.media))
    }).catch(() => {})
  }, [])
  // ===== A SAVED SKETCH =====
  // Its photo, crop, strokes and media come back as saved, so nothing is
  // saved or read again until something changes. The sketch page passes
  // the sketch along, so it opens at once; the server's copy then brings
  // only what may have changed since (the plan read, November 27, 2026).
  const opening = editing && !sketch
  useEffect(() => {
    if (!openId) return
    const seed = routerLocation.state?.sketch
    if (seed?.id === openId) openSaved(seed)
    api.get(`/api/sketches/${openId}`).then(({ data }) => {
      if (seed?.id !== openId) return openSaved(data)
      setSketch((prev) => ({ ...prev, plan_status: data.plan_status, plan_read: data.plan_read,
        focal_suggestions: data.focal_suggestions, session_choices: data.session_choices }))
    }).catch((err) => setError(isOffline(err) ? OFFLINE_MESSAGE : 'Could not open this sketch.'))
  }, [openId]) // eslint-disable-line react-hooks/exhaustive-deps

  function openSaved(data) {
    // Only the sketcher edits their sketch; anyone else sees its page.
    if (!data.is_owner) return navigate(`/sketches/${openId}`, { replace: true })
    setSketch(data)
    setPreview(resolveUrl(data.original_image_url || data.reference_image_url))
    let frame = crop.frame()
    if (data.crop_transform) {
      frame = crop.restore(data.crop_transform)
      setFramed({ url: resolveUrl(data.reference_image_url), n: 0 })
    }
    const marks = data.marks || []
    drawing.setMarks(marks)
    savedMarksRef.current = JSON.stringify(marks)
    if (data.media?.length) setMedia(data.media)
    savedMediaRef.current = JSON.stringify(data.media || [])
    if (data.plan_read) readKeyRef.current = JSON.stringify([savedMarksRef.current, frame, data.media || []])
    setOpened(new Set(TOOLS.map((t) => t.key)))
    setTool(data.final_sketch_url ? 'details' : data.plan_read ? 'tips' : 'outline')
  }

  function toggleMedia(key) {
    setMedia((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]))
  }
  // The picks save as they change, at any stage, so the sketch page shows
  // them after Done (November 27, 2026). Not only with a plan read.
  const savedMediaRef = useRef(null)
  async function saveMedia() {
    const key = JSON.stringify(media)
    if (!sketchId || key === savedMediaRef.current) return
    const form = new FormData()
    form.append('media', media.join(','))
    await api.put(`/api/sketches/${sketchId}/media`, form)
    savedMediaRef.current = key
  }
  useEffect(() => {
    const t = setTimeout(() => { saveMedia().catch(() => {}) }, 600)
    return () => clearTimeout(t)
  }, [media, sketchId]) // eslint-disable-line react-hooks/exhaustive-deps

  // ===== AUTOSAVE, AND DONE (November 26, 2026) =====
  // Everything saves as the sketcher works: Details as they type, the crop
  // when they leave Crop, the strokes a moment after they stop drawing. The
  // AI read is the one costly step, so it runs once, on Done (or when Tips
  // opens and nothing has been read for this plan yet).

  // The framed photo as saved: { url (on this device), n (a count) }.
  const [framed, setFramed] = useState(null)

  // ===== COLOR AND VALUE (shared with Edit Sketch) =====
  // They read the saved framed photo, so they wait while the crop has
  // unsaved changes. Neither changes the plan or the tips.
  const studiesReady = Boolean(sketchId) && !crop.changed()
  const value = useValueTool({ sketchId, sketch, active: tool === 'value', enabled: studiesReady, photoKey: framed?.n })
  const color = useColorTool({ sketchId, sketch, enabled: studiesReady })
  const studyPhoto = framed?.url || preview

  // The crop: baked and saved once the Crop tool closes (and the photo is
  // uploaded). Strokes are drawn on that frame.
  async function saveCrop() {
    if (!sketchId || !crop.changed()) return
    const f = crop.frame()
    const framed = new FormData()
    framed.append('old_points', '[]')
    framed.append('new_points', '[]')
    const blob = await crop.bake()
    framed.append('framed_image', blob, 'framed.jpg')
    framed.append('crop_transform', JSON.stringify({
      aspect_ratio: f.aspect_ratio,
      ...(f.aspect_ratio === 'custom' && { ratio: f.ratio }),
      zoom: f.zoom, offset_x: f.offset_x, offset_y: f.offset_y,
    }))
    await api.post(`/api/sketches/${sketchId}/focal-frame`, framed)
    crop.markSaved(f)
    // Color and Value show this framed photo; Value reads it again.
    setFramed((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(blob), n: (old?.n || 0) + 1 } })
  }
  useEffect(() => {
    if (tool !== 'crop') saveCrop().catch(() => setError('Could not save your crop.'))
  }, [tool, sketchId]) // eslint-disable-line react-hooks/exhaustive-deps

  // The strokes: 1.5 seconds after the last change.
  const marksKey = JSON.stringify(drawing.marks)
  const savedMarksRef = useRef('[]')
  async function saveMarks() {
    if (!sketchId || marksKey === savedMarksRef.current) return
    const plan = new FormData()
    plan.append('old_points', '[]')
    plan.append('new_points', '[]')
    plan.append('marks', marksKey)
    await api.post(`/api/sketches/${sketchId}/focal-frame`, plan)
    savedMarksRef.current = marksKey
  }
  useEffect(() => {
    if (!sketchId || marksKey === savedMarksRef.current) return
    const t = setTimeout(() => saveMarks().catch((err) => setError(isOffline(err)
      ? OFFLINE_MESSAGE
      : 'Could not save your strokes.')), 1500)
    return () => clearTimeout(t)
  }, [marksKey, sketchId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Everything waiting is saved now.
  async function flushAll() {
    if (!(await details.flush())) return false
    await saveCrop()
    await saveMarks()
    await saveMedia()
    // Value and Color save as they change; a change still waiting, or a
    // save that failed, counts here too (QA, November 27, 2026).
    await value.flush()
    await color.flush()
    // Voice notes, bookmarks and thumbs kept for lack of connection.
    await flushPending(sketchId)
    return true
  }

  // The AI read, for the plan as it is now. A plan read before costs no AI
  // call: the server reuses its cache.
  const [reading, setReading] = useState(false)
  const readKeyRef = useRef(null)
  const planKey = JSON.stringify([marksKey, crop.frame(), media])
  function readForm() {
    const form = new FormData()
    form.append('media', media.join(','))
    return form
  }
  async function readPlan() {
    if (!(await flushAll())) return false
    const { data } = await api.post(`/api/sketches/${sketchId}/read-plan`, readForm())
    readKeyRef.current = planKey
    setSketch((prev) => ({ ...prev, plan_status: data.plan_status }))
    return true
  }

  // ===== DONE, CLOSE AND NO CONNECTION (November 29, 2026) =====
  // One rule for every save: what could not be saved is kept on this
  // screen, and Done sends it all again, in order: a photo still to go up,
  // the details, crop, strokes, tools, studies, voice notes and bookmarks,
  // then the plan read. The connection coming back does the same, without
  // the read. Closed or reloaded before then, what was kept is lost.

  // A photo the content check refused, at Done or Close (December 1, 2026):
  // the server removed the draft built on it. Capture starts again from an
  // empty photo, with the reason beside Done.
  function photoRemoved(err) {
    const data = err?.response?.data
    if (!data?.removed) return false
    setPendingPhoto(null)
    setSketch(null)
    setPreview((old) => { if (old) URL.revokeObjectURL(old); return null })
    startOver()
    setTool('upload')
    leaveAnywayRef.current = false
    notifySketchesChanged()
    if (editing) navigate('/capture', { replace: true, state: { ...routerLocation.state, backgroundLocation: behind(openId) } })
    setError(data.detail)
    return true
  }

  // Why a save failed, for the line beside Done. err is null when the
  // details refused to save (flushAll returned false).
  function saveFailed(err) {
    const e = err || details.lastError()
    if (isOffline(e)) return OFFLINE_MESSAGE
    if (!err) {
      pickTool('details')
      // The server's reason first: a note it refused says so (content safety).
      return e?.response?.data?.detail || 'Could not save your changes. Check About the sketch and try again.'
    }
    return err.response?.data?.detail || 'Could not save your changes. Try again.'
  }

  // Saves for a sketch with a final: only the details, picks and notes.
  async function flushLocked() {
    if (!(await details.flush())) return false
    await saveMedia()
    await flushPending(sketchId)
    return true
  }

  // A first photo kept for lack of connection makes a new sketch when it
  // goes up. Upload sketch and close then carry on once that sketch is loaded.
  const afterUploadRef = useRef(null) // 'upload' | 'close'
  async function sendKeptPhoto(then) {
    const id = await sendPhoto(pendingPhoto)
    if (id && id !== sketchId) afterUploadRef.current = then
    return id
  }
  useEffect(() => {
    const then = afterUploadRef.current
    if (!then || !sketchId) return
    afterUploadRef.current = null
    if (then === 'upload') handleUpload()
    else requestClose()
  }, [sketchId]) // eslint-disable-line react-hooks/exhaustive-deps

  // The plan as it is now has not been read (or never was). Upload sketch,
  // Close and Get ideas use it.
  const planStale = !locked && readKeyRef.current !== planKey

  // Upload sketch (December 3, 2026; was Done): the end of the work here is
  // the sketch, not the plan. Everything saves, the photo's check must have
  // passed, and Upload sketch opens over Capture. Saved uploads go to the
  // sketch page. The plan is read when the sketcher asks (Get ideas) or
  // leaves, not here; a final reads a plan never read before its critique
  // (the server's safety net).
  const [uploadOpen, setUploadOpen] = useState(false)
  async function handleUpload() {
    // The phone knows it is offline: say so at once (November 29, 2026).
    if (!navigator.onLine) { setError(OFFLINE_MESSAGE); return }
    setReading(true)
    setError(null)
    leaveAnywayRef.current = false
    try {
      if (pendingPhoto) {
        const id = await sendKeptPhoto('upload')
        if (!id || id !== sketchId) return // failed, or carries on once the new sketch loads
      }
      if (!(await (locked ? flushLocked() : flushAll()))) {
        setError(saveFailed(null))
        return
      }
      if (!locked) await api.post(`/api/sketches/${sketchId}/photo-check`)
      setUploadOpen(true)
    } catch (err) {
      if (!photoRemoved(err)) setError(saveFailed(err))
    } finally {
      setReading(false)
    }
  }
  // Also on the upload screen's X (December 8, 2026): everything was saved
  // and checked when Upload sketch was pressed, so closing it leaves
  // Capture for the sketch page, as Close does, not back to the tools.
  function afterUpload() {
    setUploadOpen(false)
    // A progress sketch leaves the plan open: read it on the way out if it
    // changed. A final locks it; the server reads it before the critique.
    if (planStale) api.post(`/api/sketches/${sketchId}/read-plan`, readForm()).catch(() => {})
    notifySketchesChanged()
    navigate(`/sketches/${sketchId}`, { replace: true })
  }

  // Get ideas, in Tips (December 3, 2026): the plan as it is now is read
  // while the sketcher stays here. Only when asked, or on the way out.
  const [asking, setAsking] = useState(false)
  const [ideasLimit, setIdeasLimit] = useState(null)
  async function getIdeas() {
    if (!navigator.onLine) { setError(OFFLINE_MESSAGE); return }
    setAsking(true)
    setError(null)
    setIdeasLimit(null)
    try {
      if (!(await readPlan())) setError(saveFailed(null))
    } catch (err) {
      // Today's ideas are used up (ai_limits.py): said in Tips, not as an error.
      if (err?.response?.status === 429) setIdeasLimit(err.response.data?.detail || "That's all the ideas for today. More tomorrow.")
      else if (!photoRemoved(err)) setError(saveFailed(err))
    } finally {
      setAsking(false)
    }
  }

  // The connection drops: say so at once, beside Done. It is back: clear
  // that, and send what was kept. The read waits for Done.
  useEffect(() => {
    function gone() { setError(OFFLINE_MESSAGE) }
    function back() {
      setError((e) => (e === OFFLINE_MESSAGE ? null : e))
      if (pendingPhoto) { sendPhoto(pendingPhoto); return }
      if (!sketchId) return
      ;(locked ? flushLocked() : flushAll()).catch(() => {})
    }
    window.addEventListener('offline', gone)
    window.addEventListener('online', back)
    return () => {
      window.removeEventListener('offline', gone)
      window.removeEventListener('online', back)
    }
  })

  // The plan is read when the sketcher asks (Get ideas) or leaves with a
  // plan not yet read (December 3, 2026; only Done read it before). Never
  // while they draw: opening Tips reads nothing. Each read saves everything
  // first, so it reads the plan as it is.

  // Tips: check back while the plan is being read.
  const planStatus = sketch?.plan_status
  useEffect(() => {
    if (!sketchId || planStatus !== 'pending') return
    const t = setInterval(() => {
      api.get(`/api/sketches/${sketchId}`).then(({ data }) => {
        if (data.plan_status !== 'pending') setSketch((prev) => ({ ...prev, ...data }))
      }).catch(() => {})
    }, POLL_MS)
    return () => clearInterval(t)
  }, [sketchId, planStatus])

  // ===== TIPS: THE PLAN CARD (AIGuidance) =====
  // A tapped tip highlights its strokes; a "consider adding" area shows in
  // red, and a tap on it adds it as a stroke.
  const [highlightIds, setHighlightIds] = useState([])
  const [aiSuggestion, setAiSuggestion] = useState(null)
  const [suggestionTap, setSuggestionTap] = useState(0)
  const suggestedRegion = tool === 'tips' && Number.isInteger(aiSuggestion?.region_ref)
    ? (sketch?.focal_regions || [])[aiSuggestion.region_ref] || null : null

  // ===== CLOSE AND DELETE =====
  // Closing keeps the sketch, with everything saved; deleting it is a
  // choice of its own: the trash can, top right.
  function leave() {
    notifySketchesChanged()
    navigate(backgroundLocation || '/')
  }
  // Where to go once this sketch is gone: not back to its own page, which
  // would say "Sketch not found" (December 1, 2026); home instead.
  function behind(id) {
    return id && backgroundLocation?.pathname?.startsWith(`/sketches/${id}`) ? null : backgroundLocation
  }
  // A save that fails keeps Capture open, with the error, so nothing is
  // lost without the sketcher knowing (QA CAP-05, November 27, 2026).
  // Closing again leaves anyway: on a phone with no connection, the
  // sketcher must still be able to leave (November 29, 2026).
  const [closing, setClosing] = useState(false)
  const leaveAnywayRef = useRef(false)
  async function requestClose() {
    if (closing) return
    if (!leaveAnywayRef.current && !navigator.onLine && (sketchId || pendingPhoto)) {
      leaveAnywayRef.current = true
      setError(OFFLINE_MESSAGE)
      return
    }
    if (leaveAnywayRef.current || (!sketchId && !pendingPhoto)) {
      if (!sketchId) return leave()
      notifySketchesChanged()
      return navigate(`/sketches/${sketchId}`, { replace: true })
    }
    setClosing(true)
    setError(null)
    let failure = null
    try {
      if (pendingPhoto) {
        const id = await sendKeptPhoto('close')
        if (!id) failure = { offline: true }
        else if (id !== sketchId) return // carries on once the new sketch loads
      }
      if (!failure && !(await (locked ? flushLocked() : flushAll()))) failure = { err: null }
      // Leaving: a plan not read as it is now is read in the background
      // (the read runs the photo check first); otherwise just the check.
      // A refused photo is not kept.
      if (!failure && !locked) {
        // Today's ideas used up: the strokes are saved, so just the check.
        if (planStale && !ideasLimit) await api.post(`/api/sketches/${sketchId}/read-plan`, readForm())
        else await api.post(`/api/sketches/${sketchId}/photo-check`)
      }
    } catch (err) {
      if (photoRemoved(err)) { setClosing(false); return }
      // The read was refused for today's limit (after the photo check and
      // with everything saved): nothing failed, so leave.
      if (err?.response?.status !== 429) failure = { err }
    } finally {
      setClosing(false)
    }
    if (!failure) {
      notifySketchesChanged()
      return navigate(`/sketches/${sketchId}`, { replace: true })
    }
    leaveAnywayRef.current = true
    const offline = failure.offline || isOffline(failure.err || details.lastError())
    setError(offline
      ? OFFLINE_MESSAGE
      : `${saveFailed(failure.err)} Close again to leave without them.`)
  }
  const { profile } = useAuth()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  async function deleteSketch() {
    setConfirmingDelete(false)
    if (!navigator.onLine) { setError(OFFLINE_MESSAGE); return }
    setError(null)
    try {
      await api.delete(`/api/sketches/${sketchId}`)
    } catch (err) {
      if (err.response?.status !== 404) {
        setError(isOffline(err)
          ? OFFLINE_MESSAGE
          : 'Could not delete this sketch. Try again.')
        return
      }
    }
    notifySketchesChanged()
    // Back to where the sketcher was; from the deleted sketch's own page, to
    // My Studio (December 15, 2026), not Home.
    navigate(behind(sketchId) || (profile?.username ? `/sketchers/${profile.username}` : '/'))
  }

  // ===== RENDER =====
  // Before a photo, only Upload. Every tool lights up as soon as a photo
  // is picked, while it uploads.
  // ===== NUDGES (user test, December 3, 2026) =====
  // A first-time sketcher gets at most three one-line nudges toward the
  // tools, in the hint bubble over the photo, each once per device and
  // only for a tool not opened yet. Any tap, or 8 seconds, puts it away.
  const [nudge, setNudge] = useState(null)
  const showNudge = useCallback((key) => {
    let seen = []
    try { seen = JSON.parse(localStorage.getItem(NUDGES_SEEN) || '[]') } catch { /* storage off */ }
    if (seen.includes(key) || opened.has(key) || locked) return
    try { localStorage.setItem(NUDGES_SEEN, JSON.stringify([...seen, key])) } catch { /* storage off */ }
    setNudge(NUDGES[key])
  }, [opened, locked])
  useEffect(() => {
    if (!nudge) return undefined
    const away = () => setNudge(null)
    const t = setTimeout(away, 8000)
    window.addEventListener('pointerdown', away, { once: true })
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', away) }
  }, [nudge])
  // After the first crop: Outline.
  const prevToolRef = useRef(tool)
  useEffect(() => {
    if (prevToolRef.current === 'crop' && tool !== 'crop' && tool !== 'outline') showNudge('outline')
    prevToolRef.current = tool
  }, [tool]) // eslint-disable-line react-hooks/exhaustive-deps
  // After the first strokes: Value.
  const hasStrokes = drawing.marks.length > 0
  useEffect(() => {
    if (!hasStrokes || tool !== 'outline') return undefined
    const t = setTimeout(() => showNudge('value'), 2500)
    return () => clearTimeout(t)
  }, [hasStrokes]) // eslint-disable-line react-hooks/exhaustive-deps
  // A few minutes in: Tips.
  useEffect(() => {
    if (!preview) return undefined
    const t = setTimeout(() => showNudge('tips'), 3 * 60 * 1000)
    return () => clearTimeout(t)
  }, [Boolean(preview)]) // eslint-disable-line react-hooks/exhaustive-deps

  const tools = TOOLS.map((t) => {
    const disabled = opening || (t.key !== 'upload' && !preview) || (locked && PLAN_TOOLS.includes(t.key))
    return { ...t, disabled, dot: !disabled && !opened.has(t.key) }
  })
  const studyTool = tool === 'value' || tool === 'color' ? tool : null
  const hint = nudge || (tool === 'upload' && uploading ? 'Saving your photo…' : STAGE_HINTS[tool])

  let panel = null
  // Upload, Crop and Outline: their instruction is over the photo, and
  // Outline's tools float on it, so the right panel stays empty.
  if (tool === 'value') {
    panel = (
      <div className="sc-panel-body">
        <ValuePanel levels={value.levels} onLevels={value.pick} study={value.study} loading={!value.study} error={value.error} />
      </div>
    )
  } else if (tool === 'color') {
    panel = (
      <div className="sc-panel-body">
        {color.loaded ? <ColorPanel {...color.panelProps} photo={studyPhoto} />
          : <p className="animate-pulse text-md text-sc-text3">Loading your paints…</p>}
      </div>
    )
  } else if (tool === 'details' && !sketch) {
    panel = (
      <div className="sc-panel-body">
        <p className="sc-body animate-pulse">Saving your photo. Details open in a moment.</p>
      </div>
    )
  } else if (tool === 'details' && sketch) {
    panel = (
      <SketchDetailsForm d={details} sketch={sketch}
        locationUnchanged={Boolean(details.location && sketch.location && details.location.lat === sketch.location.lat && details.location.lon === sketch.location.lon)}
        extra={<MediaPicker picks={media} onToggle={toggleMedia} />}
      />
    )
  } else if (tool === 'tips') {
    // Today's ideas used up: the message takes the button's place.
    const ideasButton = (label) => ideasLimit ? (
      <p className="m-0 text-sm text-sc-text3">{ideasLimit}</p>
    ) : (
      <Button variant="secondaryOnDark" className="self-start" onClick={getIdeas} disabled={!sketchId || asking || reading}>
        <span className="flex items-center gap-2"><Icon name="sparkle" size={16} />{label}</span>
      </Button>
    )
    panel = (
      <div className="sc-panel-body">
        {planStatus === 'pending' || asking ? (
          <p className="sc-body animate-pulse">Looking at what you've drawn. Ideas in a few seconds.</p>
        ) : planStatus === 'failed' ? (
          <>
            <p className="sc-body">The ideas could not be made this time.</p>
            {ideasButton('Get ideas')}
          </>
        ) : sketch?.plan_read ? (
          <>
            {planStale && (ideasLimit ? (
              <div className="mb-4 flex flex-col gap-1">
                <p className="sc-body m-0 text-sc-text3">{ideasLimit}</p>
                <p className="sc-body m-0 text-sc-text3">From your earlier strokes.</p>
              </div>
            ) : (
              <div className="mb-4 flex items-center justify-between gap-3">
                <p className="sc-body m-0 text-sc-text3">From your earlier strokes.</p>
                {ideasButton('Fresh ideas')}
              </div>
            ))}
            <AIGuidance
            sketchId={sketchId}
            savedChoices={sketch.session_choices || []}
            planRead={sketch.plan_read}
            focalSuggestions={sketch.focal_suggestions || []}
            bookmarksLocked={locked}
            onHighlight={setHighlightIds}
            onSuggestionChange={setAiSuggestion}
            suggestionTap={suggestionTap}
            onOutline={locked ? undefined : () => pickTool('outline')}
            // An added area comes back as a stroke: the plan now has it.
            onMarksChange={(saved) => {
              // An added area is part of the plan already read: no new tips needed.
              const current = readKeyRef.current === planKey
              drawing.setMarks(saved)
              savedMarksRef.current = JSON.stringify(saved)
              if (current) readKeyRef.current = JSON.stringify([savedMarksRef.current, crop.frame(), media])
            }}
            />
          </>
        ) : locked ? (
          <p className="sc-body">No ideas were made for this sketch.</p>
        ) : (
          <>
            <p className="sc-body">Ideas build on what you outline, or on the photo if you haven't yet. Ask whenever you like.</p>
            {ideasButton('Get ideas')}
          </>
        )}
      </div>
    )
  }

  return (
    <SketchModal fill title="Capture" onClose={requestClose} onDelete={sketchId ? () => setConfirmingDelete(true) : undefined}>
      <ConfirmDialog
        open={confirmingDelete}
        title="Delete this sketch?"
        message="This deletes the sketch: the photo and everything you set up."
        confirmLabel="Delete"
        cancelLabel="Keep it"
        onConfirm={deleteSketch}
        onCancel={() => setConfirmingDelete(false)}
      />
      <ConfirmDialog
        open={confirmingReplace}
        title="Replace this photo?"
        message={editing
          ? 'Changing the reference photo would remove all analysis. Do you want to continue?'
          : 'A new photo starts this sketch over.'}
        confirmLabel="Replace photo"
        cancelLabel="Keep this one"
        onConfirm={replacePhoto}
        onCancel={() => setConfirmingReplace(false)}
      />
      <ConfirmDialog
        open={confirmingCrop}
        title="Change the crop?"
        message={editing && sketch?.plan_read
          ? 'Changing the crop clears your strokes and reruns the analysis. Do you want to continue?'
          : 'Changing the crop clears your strokes. Do you want to continue?'}
        confirmLabel="Clear strokes"
        cancelLabel="Keep my strokes"
        onConfirm={() => { setConfirmingCrop(false); setPlanChangeOk(true); drawing.clear() }}
        onCancel={() => setConfirmingCrop(false)}
      />
      <ConfirmDialog
        open={confirmingStrokes}
        title="Change your strokes?"
        message="Changing your strokes reruns the analysis. Do you want to continue?"
        confirmLabel="Continue"
        cancelLabel="Keep my strokes"
        onConfirm={() => { setConfirmingStrokes(false); setPlanChangeOk(true) }}
        onCancel={() => setConfirmingStrokes(false)}
      />
      {/* No capture attribute: the phone offers the camera and the library. */}
      <input ref={inputRef} type="file" accept="image/*,.heic" onChange={handleFile} className="hidden" />

      {/* ===== LEFT: PHOTO STAGE ===== */}
      {/* --frame-ratio: the frame's width / height, for the phone's stage height. */}
      <div className={`relative flex min-h-0 flex-1 flex-col bg-sc-modal ${preview ? '' : 'min-h-[55vh]'}`}
        style={{ '--frame-ratio': crop.ratio }}>
        {preview ? (
          <>
          {/* Color and Value show their own photo strip. The crop stage stays
              mounted, hidden, since saving the crop draws from it. */}
          {studyTool && <StageStrip key={studyTool} panels={(studyTool === 'value' ? value : color).panels(studyPhoto)} />}
          <div className={studyTool ? 'hidden' : 'contents'}>
          <ImagePanel
            containerRef={crop.containerRef}
            imgRef={crop.imgRef}
            svgRef={svgRef}
            boxSize={crop.boxSize}
            imageUrl={preview}
            // A saved photo comes from the server: read with CORS, so a new crop can be baked from it.
            crossOrigin={preview.startsWith('blob:') ? undefined : 'anonymous'}
            imageClassName={uploading ? 'opacity-80' : ''}
            zoom={crop.zoom}
            offset={crop.offset}
            box={crop.box}
            heightClass="min-h-0 flex-1"
            padClass="p-0 md:px-0 md:py-[var(--stage-inset)]"
            cropFrame={tool === 'crop'}
            cropRect={crop.cropRect}
            boxShift={crop.boxShift}
            cornerHandlers={tool === 'crop' ? cornerHandlers : undefined}
            {...(tool === 'crop' ? cropHandlers : tool === 'outline' ? outlineHandlers : {})}
            onImageLoad={crop.handleImageLoad}
          >
            {/* The rule-of-thirds grid on the photo, always (user test,
                December 3, 2026: it helped place the subjects). Crop draws
                its own. */}
            {tool !== 'crop' && <RuleOfThirdsGrid svg />}
            <Fade show={tool !== 'crop'}>
              <MarksLayer marks={drawing.marks} live={drawing.live} highlight={tool === 'tips' ? highlightIds : []} />
            </Fade>
            {suggestedRegion && (
              <ShapeOutlineOverlay focalRegions={[suggestedRegion]} regionLabel={aiSuggestion?.label}
                onRegionClick={() => setSuggestionTap((n) => n + 1)} />
            )}
          </ImagePanel>
          </div>
          </>
        ) : opening ? (
          // A saved sketch on its way: not the empty Upload screen.
          <p className="m-auto animate-pulse text-md text-sc-text3">Opening your sketch…</p>
        ) : (
          <PhotoDropzone
            title="Photograph the scene you'll draw"
            text={captureEvent
              ? `Sketching at ${captureEvent.title}. Stand where you'll sketch from. Location and a title come from this photo.`
              : "Stand where you'll sketch from. Location and a title come from this photo."}
            onClick={pickPhoto}
          />
        )}

        {/* The drawing tools float on the photo, in the corner nearest the
            tool row (November 27, 2026): bottom right on a phone, where the
            row is under the photo; top right on a computer, beside it. */}
        {tool === 'outline' && (
          <div className="absolute bottom-4 right-4 md:bottom-auto md:top-3">
            <MarkRail {...markTools} disabled={reading} />
          </div>
        )}

        {preview && hint && (
          <p className={`pointer-events-none absolute left-1/2 top-3 w-max max-w-[calc(100%-24px)] -translate-x-1/2 rounded-[10px] border-[1.5px] bg-sc-rail px-3 py-2 text-center text-base font-medium ${nudge ? 'border-white/30' : 'border-sc-rail-border'}`}>
            {hint}
          </p>
        )}
      </div>

      {/* ===== RIGHT: TOOLS ===== */}
      {/* Phone: a Dock under the photo. Drag it up and the photo shrinks to
          fit; down, and the photo fills the screen (December 3, 2026). */}
      <Dock open={dockOpen} setOpen={setDockOpen} className="sc-panel-pinned" label="the tools"
        head={<ToolRow tools={tools} active={opening ? null : tool} onPick={(key) => (key === 'upload' ? (pickTool('upload'), pickPhoto()) : pickTool(key))} />}
        footer={(
        <div className="sc-footer sc-footer-pinned">
          {/* Everything saves as you go. Delete is the trash can, top right.
              An error sits here, beside Done, where it is always in view. */}
          {locked && error && <p role="alert" className="mr-auto text-sm leading-snug text-accent">{error}</p>}
          {/* A sketch with its final only has details left to edit: Done
              saves them and returns to the sketch page, as Close does
              (December 8, 2026). Upload sketch is for sketches in progress. */}
          {locked ? (
            <Button variant="action" onClick={requestClose} disabled={closing}>
              {closing ? 'Saving…' : 'Done'}
            </Button>
          ) : (
            <>
              {/* Done: save and back to the sketch page, as Close does
                  (December 10, 2026). Upload sketch adds photos of the sketch. */}
              {/* Upload sketch is dark, so Done stays the one yellow button
                  (December 12, 2026). */}
              {/* Upload sketch sits at the left of the footer, Done at the right
                  (December 12, 2026); an error goes between, beside Done. */}
              <Button variant="secondaryOnDark" className="mr-auto" onClick={handleUpload} disabled={(!sketchId && !pendingPhoto) || uploading || reading}>
                {reading ? 'Saving…' : 'Upload sketch'}
              </Button>
              {error && <p role="alert" className="text-sm leading-snug text-accent">{error}</p>}
              <Button variant="action" onClick={requestClose} disabled={closing || uploading || reading || (!sketchId && !pendingPhoto)}>
                {closing ? 'Saving…' : 'Done'}
              </Button>
            </>
          )}
        </div>
        )}>
        {panel}
      </Dock>
      {uploadOpen && sketch && (
        <UploadSketchModal sketch={{ ...sketch, uploads: sketch.uploads || [] }}
          onClose={afterUpload} onDone={afterUpload} />
      )}
    </SketchModal>
  )
}
