import { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, Marker, Popup, TileLayer, ZoomControl, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import BasePage from '../components/common/BasePage'
import LocationSearchField from '../components/common/LocationSearchField'
import SketchCard from '../components/common/SketchCard'
import SketchPins from '../components/common/SketchPins'
import EventCard from '../components/common/EventCard'
import { eventDay } from '../lib/events'
import { BackToSketch, pinIcon } from '../components/common/LocationMap'
import { useSheetDrag } from '../lib/useSheetDrag'
import { api } from '../lib/api'

// The time filter, in place of Google Maps' category pills.
const PERIODS = [
  { key: '3m', label: 'Past 3 months', days: 92 },
  { key: '1y', label: 'Past year', days: 365 },
  { key: 'all', label: 'All', days: null },
]

const NEAR_ZOOM = 13

// Starts at the sketcher's location when the browser gives it.
function StartAtMe({ onReady }) {
  const map = useMap()
  useEffect(() => {
    if (!navigator.geolocation) return onReady()
    navigator.geolocation.getCurrentPosition(
      (pos) => { map.setView([pos.coords.latitude, pos.coords.longitude], NEAR_ZOOM); onReady({ lat: pos.coords.latitude, lon: pos.coords.longitude }) },
      () => onReady(),
      { timeout: 8000, maximumAge: 600000 },
    )
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

// Only the part of the map beside the panel counts as "in view".
const visibleBounds = (map) => {
  const size = map.getSize()
  const x = Math.min(panelInset(), size.x - 1)
  return L.latLngBounds(map.containerPointToLatLng([x, 0]), map.containerPointToLatLng([size.x, size.y]))
}

// The map's view, whenever it stops moving.
function ViewWatcher({ onView }) {
  const visible = () => visibleBounds(map)
  const map = useMapEvents({ moveend: () => onView(visible()), resize: () => onView(visible()) })
  useEffect(() => { onView(visible()) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

// The floating panel covers the left of the map on a computer: what the map
// fits or centres goes in the part that shows (on a phone the panel sits on
// top, and the whole width shows).
const PANEL_PX = 384
const panelInset = () => (window.innerWidth >= 768 ? PANEL_PX : 0)
const fitOptions = (extra = {}) => ({ paddingTopLeft: [panelInset() + 24, 24], paddingBottomRight: [24, 24], ...extra })

// A searched place: the whole of it in view (a city, a district), else
// close around its point.
function flyToPlace(map, place, zoom = NEAR_ZOOM) {
  if (place.bbox) {
    const [s, n, w, e] = place.bbox
    map.flyToBounds([[s, w], [n, e]], fitOptions({ maxZoom: 15, duration: 0.8 }))
  } else {
    // The point in the middle of the part of the map that shows.
    const pt = map.project([place.lat, place.lon], zoom).subtract([panelInset() / 2, 0])
    map.flyTo(map.unproject(pt, zoom), zoom, { duration: 0.8 })
  }
}
function FlyTo({ place }) {
  const map = useMap()
  useEffect(() => {
    if (place) flyToPlace(map, place)
  }, [place?.lat, place?.lon]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

// Back to what the map was showing, once it has left the view (November 14,
// 2026): the sketch picked in the list, else the searched place, else where
// the map started (the sketcher's location).
function ExploreBack({ anchor }) {
  const map = useMap()
  if (!anchor) return null
  return (
    <BackToSketch markers={[anchor]} label={anchor.label}
      inView={() => visibleBounds(map)}
      corner={panelInset() ? 'bottomright' : 'topright'}
      onBack={() => flyToPlace(map, anchor, Math.max(map.getZoom(), NEAR_ZOOM))} />
  )
}

// Events in view (design doc, item 49): a date tile each, never grouped,
// above the sketches' pins; a tile opens the event's card.
function EventPins({ events, picked }) {
  return events.map((e) => {
    const { day, month } = eventDay(e)
    return (
      <Marker key={e.id} position={[e.location.lat, e.location.lon]} zIndexOffset={picked === e.id ? 2000 : 500}
        icon={pinIcon({ variant: 'event', day, month, big: picked === e.id, past: new Date(e.ends_at) < new Date() })}>
        <Popup minWidth={240} maxWidth={260} className="explore-popup">
          <EventCard event={e} />
        </Popup>
      </Marker>
    )
  })
}

/**
 * Explore (design doc, Search): the whole page is the map. A floating panel
 * in the top left searches for a place; the time filter sits beside it.
 * Opens at the sketcher's location, showing shared sketches made nearby in
 * the past 3 months. Each sketch is a red pin; a pin opens its SketchCard.
 */
export default function Explore() {
  const [place, setPlace] = useState(null)
  // The time filter is set aside for now (all dates): it comes back as a
  // filter panel once there are enough sketches to need it.
  const [period, setPeriod] = useState('all')
  const [topPlaces, setTopPlaces] = useState([]) // the most sketched cities, as pills
  const [mine, setMine] = useState(false) // only my sketches: my sketching trail
  const [bounds, setBounds] = useState(null)
  const [located, setLocated] = useState(false) // the start position is settled
  const [sketches, setSketches] = useState([])
  const [events, setEvents] = useState([]) // events in view (not with My sketches Only)
  const [loading, setLoading] = useState(false)
  const [map, setMap] = useState(null)
  const [picked, setPicked] = useState(null) // the sketch picked in the list
  const [pickedAt, setPickedAt] = useState(null) // where it is, kept when it scrolls out of the list
  const [home, setHome] = useState(null) // where the map started: the sketcher's location
  const timer = useRef(null)
  // On a phone the panel is the bottom sheet of Create and Edit Sketch:
  // drag its handle up for more results, down to just the search.
  const [sheetOpen, setSheetOpen] = useState(true)
  const sheet = useSheetDrag(sheetOpen, setSheetOpen, '.explore-top')

  // A card in the list: its pin to the centre of the map, at the same zoom.
  function centreOn(s) {
    setPicked(s.id)
    setPickedAt(s.location ? { lat: s.location.lat, lon: s.location.lon, label: 'Back to the picked sketch' } : null)
    if (!map || !s.location) return
    const pt = map.project([s.location.lat, s.location.lon]).subtract([panelInset() / 2, 0])
    map.panTo(map.unproject(pt), { animate: true })
    if (!panelInset()) setSheetOpen(false) // a phone: fold the sheet so the pin shows
  }

  // Sketches in view, a moment after the map stops or the filter changes.
  useEffect(() => {
    if (!bounds || !located) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const days = PERIODS.find((p) => p.key === period).days
      setLoading(true)
      api.get('/api/sketches/explore', {
        params: {
          south: Math.max(-90, bounds.getSouth()), north: Math.min(90, bounds.getNorth()),
          west: Math.max(-180, bounds.getWest()), east: Math.min(180, bounds.getEast()),
          ...(days ? { since_days: days } : {}),
          ...(mine ? { mine: true } : {}),
        },
      })
        .then(({ data }) => setSketches(data))
        .catch(() => setSketches([]))
        .finally(() => setLoading(false))
      if (mine) setEvents([])
      else {
        api.get('/api/events', {
          params: {
            south: Math.max(-90, bounds.getSouth()), north: Math.min(90, bounds.getNorth()),
            west: Math.max(-180, bounds.getWest()), east: Math.min(180, bounds.getEast()),
          },
        }).then(({ data }) => setEvents(data.filter((e) => e.location))).catch(() => setEvents([]))
      }
    }, 300)
    return () => clearTimeout(timer.current)
  }, [bounds, period, located, mine])

  // My sketches Only and a place are two separate queries: starting one
  // ends the other (the place's pill and the search box clear).
  function choosePlace(next) {
    setPlace(next)
    if (next) setMine(false)
  }

  // My sketches: the map fits all of them, wherever they are.
  async function toggleMine() {
    const next = !mine
    setMine(next)
    setPicked(null)
    setPickedAt(null)
    if (next) setPlace(null)
    if (!next || !map) return
    try {
      const { data } = await api.get('/api/sketches/explore', { params: { south: -90, north: 90, west: -180, east: 180, mine: true } })
      const pts = data.filter((s) => s.location).map((s) => [s.location.lat, s.location.lon])
      if (pts.length === 1) map.flyTo(pts[0], NEAR_ZOOM, { duration: 0.8 })
      else if (pts.length > 1) map.flyToBounds(pts, fitOptions({ maxZoom: 15, duration: 0.8 }))
    } catch { /* the map stays where it is */ }
  }


  useEffect(() => {
    // With My sketches Only: my places and my counts.
    api.get('/api/explore/places', { params: mine ? { mine: true } : {} })
      .then(({ data }) => setTopPlaces(data)).catch(() => setTopPlaces([]))
  }, [mine])

  // Explore is about where: the list runs nearest first, from the middle of
  // the map (which starts at the sketcher's location). Every other list is
  // latest to oldest (October 30, 2026).
  const pins = useMemo(() => {
    const located = sketches.filter((s) => s.location)
    if (!bounds) return located
    const c = bounds.getCenter()
    const away = (s) => (s.location.lat - c.lat) ** 2 + ((s.location.lon - c.lng) * Math.cos((c.lat * Math.PI) / 180)) ** 2
    return [...located].sort((a, b) => away(a) - away(b))
  }, [sketches, bounds])
  const shownEvents = mine ? [] : events // My sketches Only is sketches by nature

  const pills = (
    <div className="flex gap-2 overflow-x-auto" role="radiogroup" aria-label="When">
      {PERIODS.map((p) => (
        <button key={p.key} type="button" role="radio" aria-checked={period === p.key} onClick={() => setPeriod(p.key)}
          className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold shadow-md transition-colors ${
            period === p.key ? 'border-ink bg-ink text-white' : 'border-black/10 bg-white text-ink hover:bg-black/5'
          }`}>
          {p.label}
        </button>
      ))}
    </div>
  )

  return (
    <BasePage fullBleed className="">
        <MapContainer ref={setMap} center={[20, 0]} zoom={2} zoomControl={false} scrollWheelZoom className="!absolute inset-0 h-full w-full">
          <TileLayer
            attribution='Tiles &copy; Esri &mdash; Sources: Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          />
          {/* Top right on a phone, clear of the bottom sheet. */}
          <ZoomControl position={panelInset() ? 'bottomright' : 'topright'} />
          <StartAtMe onReady={(at) => { setLocated(true); if (at) setHome({ ...at, label: 'Back to where you are' }) }} />
          <ViewWatcher onView={setBounds} />
          <FlyTo place={place} />
          <ExploreBack anchor={(picked && pickedAt) || (place && { ...place, label: `Back to ${place.label || 'the place'}` }) || home} />
          <SketchPins sketches={pins} picked={picked} fit={fitOptions} />
          <EventPins events={shownEvents} picked={picked} />
        </MapContainer>

        {/* The panel: the place search, the place pills and the sketches in
            view. A floating card on a computer; the white bottom sheet on a
            phone, folded down to the search. */}
        <div ref={sheet.ref} style={{ ...sheet.style, '--sheet-max-h-dynamic': '40dvh' }}
          className={`sc-sheet ${sheet.className} flex flex-col bg-white max-md:!z-[1100] md:absolute md:left-3 md:top-3 md:z-[1000] md:max-h-[calc(100%-24px)] md:w-[360px] md:rounded-xl md:shadow-lg ${
            sheetOpen ? '' : 'max-md:[&_.explore-more]:hidden'
          }`}>
          <button type="button" className="sc-sheet-handle touch-none" {...sheet.handleProps}
            aria-label={sheetOpen ? 'Fold the results down' : 'Show the results'} aria-expanded={sheetOpen}>
            <span />
          </button>
          <div className="flex min-h-0 flex-1 flex-col p-2 max-md:px-3 max-md:pb-3 max-md:pt-0">
            <div className="explore-top" onFocus={() => setSheetOpen(true)}>
              {/* Remounted when My sketches Only turns on, so half-typed text clears too. */}
              <LocationSearchField key={mine ? 'mine' : 'all'} location={place} onLocationChange={choosePlace} withBounds />
            </div>
            <div className="explore-more flex min-h-0 flex-1 flex-col">
            {/* The most sketched places: a tap takes the map there. With My
                sketches Only they are my places, and the filter stays on. */}
            {topPlaces.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-1 pt-2">
                {topPlaces.map((t) => (
                  <button key={t.label} type="button" onClick={() => (mine ? setPlace : choosePlace)({ label: t.label, lat: t.lat, lon: t.lon, bbox: t.bbox })}
                    aria-pressed={place?.label === t.label}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      place?.label === t.label ? 'border-ink bg-ink text-white' : 'border-ink/20 bg-white text-ink hover:border-ink'
                    }`}>
                    {t.label} <span className="font-normal opacity-60">{t.count}</span>
                  </button>
                ))}
              </div>
            )}
            <p className={`m-0 px-1 pt-1.5 text-xs text-ink/60 ${loading ? 'animate-pulse' : ''}`}>
              {loading ? 'Finding sketches…'
                : mine ? `You have ${pins.length} ${pins.length === 1 ? 'sketch' : 'sketches'} in view.`
                : [shownEvents.length ? `${shownEvents.length} ${shownEvents.length === 1 ? 'event' : 'events'}` : null,
                  `${pins.length} ${pins.length === 1 ? 'sketch' : 'sketches'}`].filter(Boolean).join(' · ') + ' in view'}
            </p>
            {/* None in view within the time filter: offer every date. */}
            {!loading && pins.length === 0 && period !== 'all' && (
              <p className="m-0 px-1 pt-1 text-xs text-ink/60">
                None from the {PERIODS.find((p) => p.key === period).label.toLowerCase()}.{' '}
                <button type="button" className="font-semibold text-ink underline" onClick={() => setPeriod('all')}>Show all dates</button>
              </p>
            )}
            {/* The sketches in view, one under another; a card moves the map to it. */}
            {(pins.length > 0 || shownEvents.length > 0) && (
              <ul className="m-0 mt-2 flex min-h-0 flex-1 list-none flex-col gap-2 overflow-y-auto p-1">
                {/* Events first: there are few, and they have a date. */}
                {shownEvents.map((e) => (
                  <li key={e.id}>
                    <EventCard event={e} compact selected={picked === e.id} onSelect={centreOn} />
                  </li>
                ))}
                {pins.map((s) => (
                  <li key={s.id}>
                    <SketchCard sketch={s} compact selected={picked === s.id} onSelect={centreOn} showStatus={mine} />
                  </li>
                ))}
              </ul>
            )}
            </div>
          </div>
          {/* The time filter, set aside for now (see `period`):
          <div className="md:hidden">{pills}</div> */}
        </div>
        {/* <div className="absolute left-[388px] top-3 z-[1000] hidden md:block">{pills}</div> */}
        {/* Where the time filter was: my filters (My sketches; My events later). */}
        <div className="absolute left-3 top-3 z-[1000] flex flex-wrap gap-2 md:left-[388px]">
          {[
            ['mine', 'My sketches Only', mine, toggleMine],
          ].map(([key, label, on, onClick]) => (
            <button key={key} type="button" aria-pressed={on} onClick={onClick}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold shadow-md transition-colors ${
                on ? 'border-ink bg-ink text-white' : 'border-black/10 bg-white text-ink hover:bg-black/5'
              }`}>
              {label}
            </button>
          ))}
        </div>
    </BasePage>
  )
}
