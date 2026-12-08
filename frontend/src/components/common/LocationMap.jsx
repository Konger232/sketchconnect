import { useEffect, useMemo, useState } from 'react'
import L from 'leaflet'
import Icon from './Icon'
import MapResizeHandle, { MapFit, useMapResize } from './MapResizeHandle'
import { Circle, MapContainer, TileLayer, Marker, Popup, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'

// Leaflet finds its default marker images by a CSS path that a Vite
// build breaks. Point it at the bundled files instead.
delete L.Icon.Default.prototype._getIconUrl
L.Icon.Default.mergeOptions({ iconUrl: markerIcon, iconRetinaUrl: markerIcon2x, shadowUrl: markerShadow })

// Pins drawn with the app's own classes (index.css .ed-pin*), for
// SketchListMapView: a teardrop per sketch, a count disc per place, or the
// "this sketch" dot. Leaflet takes the markup as a string.
const PIN_SVG = '<svg viewBox="0 0 18 24" width="18" height="24" aria-hidden="true"><path fill="currentColor" d="M9 0C4 0 0 3.9 0 8.8 0 15.4 9 24 9 24s9-8.6 9-15.2C18 3.9 14 0 9 0z"/><circle cx="9" cy="8.8" r="3.2" fill="#fff"/></svg>'

// A read-only map shows the design's pin; a draggable one keeps Leaflet's.
const readOnlyIcon = L.divIcon({
  className: '',
  html: `<span class="ed-pin" data-active="true">${PIN_SVG}</span>`,
  iconSize: [18, 24],
  iconAnchor: [9, 24],
})

export function pinIcon(pin) {
  if (pin.variant === 'center') {
    return L.divIcon({ className: '', html: '<span class="ed-pin-center"></span>', iconSize: [14, 14], iconAnchor: [7, 7] })
  }
  if (pin.variant === 'count') {
    return L.divIcon({
      className: '',
      html: `<span class="ed-pin-count" data-active="${Boolean(pin.active)}">${pin.count}</span>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    })
  }
  // event: a date tile (Explore): the day and month, with a tail.
  if (pin.variant === 'event') {
    const size = pin.big ? 48 : 38
    return L.divIcon({
      className: '',
      html: `<span class="ed-pin-event${pin.big ? ' ed-pin-event-big' : ''}${pin.past ? ' ed-pin-event-past' : ''}" style="width:${size}px;height:${size}px"><b>${pin.day}</b><i>${pin.month}</i></span>`,
      iconSize: [size, size + 8],
      iconAnchor: [size / 2, size + 8],
      popupAnchor: [0, -size - 4],
    })
  }
  // avatar: the sketcher's round picture as the pin (Explore: who sketched
  // what, near me); big when picked; a dashed grey ring when not finished.
  if (pin.variant === 'avatar') {
    const size = pin.big ? 48 : 36
    const src = String(pin.src || '').replace(/"/g, '&quot;')
    return L.divIcon({
      className: '',
      html: `<span class="ed-pin-avatar${pin.big ? ' ed-pin-avatar-big' : ''}${pin.draft ? ' ed-pin-avatar-draft' : ''}" style="width:${size}px;height:${size}px"><img src="${src}" alt="" class="${pin.fallback ? 'ed-pin-avatar-smiley' : ''}"/></span>`,
      iconSize: [size, size + 8],
      iconAnchor: [size / 2, size + 8],
      popupAnchor: [0, -size - 4],
    })
  }
  // big: the pin picked (Explore's list), twice the size, with a halo.
  if (pin.big) {
    return L.divIcon({
      className: '',
      html: `<span class="ed-pin ed-pin-big" data-active="${Boolean(pin.active)}">${PIN_SVG.replace('width="18" height="24"', 'width="36" height="48"')}</span>`,
      iconSize: [36, 48],
      iconAnchor: [18, 48],
    })
  }
  return L.divIcon({
    className: '',
    html: `<span class="ed-pin" data-active="${Boolean(pin.active)}">${PIN_SVG}</span>`,
    iconSize: [18, 24],
    iconAnchor: [9, 24],
  })
}

// Flies the map to `focus` { lat, lon, zoom? } when it changes (a place
// picked in the search over the map).
export function FlyTo({ focus }) {
  const map = useMap()
  useEffect(() => {
    if (focus) map.flyTo([focus.lat, focus.lon], focus.zoom || 13, { duration: 0.8 })
  }, [focus?.lat, focus?.lon]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

// Clicks on the map itself, to close an open pin card.
export function MapClicks({ onMapClick }) {
  useMapEvents({ click: () => onMapClick?.() })
  return null
}

// Child of MapContainer only — useMapEvents needs the Leaflet map context,
// which only exists inside <MapContainer>, so this can't be inlined into
// the parent component's own body.
function ClickToSetLocation({ onLocationChange }) {
  useMapEvents({
    click(e) {
      onLocationChange({ lat: e.latlng.lat, lon: e.latlng.lng })
    },
  })
  return null
}

// Fits the view to every marker (or centres on a single one). Needed
// because MapContainer's center/zoom props are only read once, on mount.
export function FitToMarkers({ markers, zoom }) {
  const map = useMap()
  const key = markers.map((p) => `${p.lat},${p.lon}`).join('|')
  useEffect(() => {
    if (markers.length === 0) return
    if (markers.length === 1) {
      map.setView([markers[0].lat, markers[0].lon], zoom)
    } else {
      map.fitBounds(markers.map((p) => [p.lat, p.lon]), { padding: [30, 30], maxZoom: 15 })
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

// A button that brings the sketch (or the pins) back into view after a scroll
// or a drag carried the map away (November 14, 2026). It shows only while
// none of `markers` is in view, and hides again once one is.
//
//   markers   [{ lat, lon }] the anchors
//   zoom      one anchor comes back at this zoom; several are fitted together
//   onBack    instead of the default fly (Explore's own fit around its panel)
//   inView()  the part of the map that counts as in view (default: all of it)
//   corner    'topleft' (under the zoom buttons) | 'topright' | 'bottomright'
export function BackToSketch({ markers, zoom = 13, label = 'Back to the sketch', onBack, inView, corner = 'topleft' }) {
  const map = useMap()
  const [away, setAway] = useState(false)
  const key = (markers || []).map((p) => `${p.lat},${p.lon}`).join('|')
  const check = () => {
    if (!markers?.length) { setAway(false); return }
    const view = inView ? inView() : map.getBounds()
    setAway(!markers.some((p) => view.contains([p.lat, p.lon])))
  }
  useMapEvents({ moveend: check, zoomend: check, resize: check })
  useEffect(() => { check() }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  // A tap on the button must not reach the map (a click there closes cards).
  const hold = (el) => { if (el) { L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el) } }
  if (!markers?.length || !away) return null
  const back = () => {
    if (onBack) return onBack()
    if (markers.length === 1) map.flyTo([markers[0].lat, markers[0].lon], zoom, { duration: 0.6 })
    else map.flyToBounds(markers.map((p) => [p.lat, p.lon]), { padding: [30, 30], maxZoom: 15, duration: 0.6 })
  }
  const place = {
    topleft: ['leaflet-top leaflet-left', { top: 74 }],
    topright: ['leaflet-top leaflet-right', { top: 74 }],
    bottomright: ['leaflet-bottom leaflet-right', { bottom: 92 }],
  }[corner]
  return (
    <div ref={hold} className={place[0]} style={place[1]}>
      <div className="leaflet-control leaflet-bar">
        <button type="button" onClick={back} title={label} aria-label={label}
          className="flex h-[30px] w-[30px] items-center justify-center bg-white text-ink hover:bg-[#f4f4f4]">
          <Icon name="location" size={15} className="text-[var(--pin-active)]" />
        </button>
      </div>
    </div>
  )
}

// "Use my current location", in the top-right corner of an editable map
// (the Home area, December 8, 2026). A tap does not reach the map.
function LocateControl({ onLocate, busy }) {
  const hold = (el) => { if (el) { L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el) } }
  return (
    <div ref={hold} className="leaflet-top leaflet-right">
      <div className="leaflet-control leaflet-bar">
        <button type="button" onClick={onLocate} disabled={busy} title="Use my current location" aria-label="Use my current location"
          className={`flex h-[30px] w-[30px] items-center justify-center bg-white text-ink hover:bg-[#f4f4f4] ${busy ? 'animate-pulse' : ''}`}>
          <Icon name="location" size={15} className="text-[var(--pin-active)]" />
        </button>
      </div>
    </div>
  )
}

// hint: the line under an editable map. Off where the page explains it.
//
// Custom pins (SketchListMapView): `pins` [{ id, lat, lon, variant
// ('pin' | 'count' | 'center'), count, active }] replace the default
// markers. onPinClick(pin, { x, y }) gets the pin's position in the map, in
// px, so a card can open beside it. `ring` { lat, lon, radius } draws a
// dashed circle (radius in metres). onMapClick: a click on empty map.
export default function LocationMap({
  lat, lon, label, points, zoom = 13, editable = false, onLocationChange, height = 'h-72', hint = true,
  pins, onPinClick, onMapClick, ring, rounded = true, focus, resizable = true, onLocate, locating = false,
}) {
  // Every map box can be dragged taller (December 2, 2026). Off only where
  // the box fills a fixed tile (SketchDetail's place tile beside the photo).
  const resize = useMapResize()
  const custom = Boolean(pins?.length)
  const markers = custom ? pins : points?.length ? points : (lat != null && lon != null ? [{ lat, lon, label }] : [])
  const icons = useMemo(() => (custom ? pins.map(pinIcon) : []), [custom, pins])

  if (markers.length === 0 && !editable) {
    return (
      <div className={`flex ${height} items-center justify-center rounded-lg bg-black/5 text-sm text-ink/50`}>
        No location recorded yet
      </div>
    )
  }

  // No location yet but editable (a fresh sketch with no embedded GPS) —
  // fall back to a wide, neutral world view so there's something to click.
  const center = markers.length > 0
    ? [
        markers.reduce((sum, p) => sum + p.lat, 0) / markers.length,
        markers.reduce((sum, p) => sum + p.lon, 0) / markers.length,
      ]
    : [20, 0]
  const initialZoom = markers.length > 0 ? (markers.length > 1 ? 11 : zoom) : 2

  return (
    <div>
      {/* The box holds the size: MapContainer's own props are fixed once it mounts. */}
      {/* The map fills the box absolutely: a box sized only by min-height
          (SketchDetail's tile, "h-full min-h-[256px]") gave an h-full map
          zero height (December 8, 2026). */}
      <div ref={resize.box} className={`relative ${height} w-full`} style={resize.style}>
      <MapContainer center={center} zoom={initialZoom} scrollWheelZoom style={{ position: 'absolute', inset: 0 }} className={rounded ? 'rounded-lg' : ''}>
        <MapFit height={resize.height} />
        <TileLayer
            attribution='Tiles &copy; Esri &mdash; Sources: Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          />
        {editable && <ClickToSetLocation onLocationChange={onLocationChange} />}
        {onLocate && <LocateControl onLocate={onLocate} busy={locating} />}
        {!editable && <FitToMarkers markers={markers} zoom={zoom} />}
        {!editable && <BackToSketch markers={markers} zoom={zoom} label={markers.length > 1 ? 'Back to the sketches' : 'Back to the sketch'} />}
        {onMapClick && <MapClicks onMapClick={onMapClick} />}
        {focus && <FlyTo focus={focus} />}
        {ring && (
          <Circle
            center={[ring.lat, ring.lon]}
            radius={ring.radius}
            pathOptions={{ color: '#111111', weight: 1.5, dashArray: '6 6', fillOpacity: 0.04 }}
          />
        )}

        {custom && pins.map((p, i) => (
          <Marker
            key={p.id ?? i}
            position={[p.lat, p.lon]}
            icon={icons[i]}
            zIndexOffset={p.active ? 1000 : p.variant === 'center' ? 500 : 0}
            eventHandlers={onPinClick && p.variant !== 'center' ? {
              click: (e) => {
                L.DomEvent.stopPropagation(e)
                const pt = e.target._map.latLngToContainerPoint(e.latlng)
                onPinClick(p, { x: pt.x, y: pt.y })
              },
            } : undefined}
          />
        ))}

        {!custom && markers.map((p, i) => (
          <Marker
            key={i}
            position={[p.lat, p.lon]}
            {...(editable ? {} : { icon: readOnlyIcon })}
            draggable={editable}
            eventHandlers={editable ? {
              dragend: (e) => {
                const { lat: newLat, lng: newLon } = e.target.getLatLng()
                onLocationChange({ lat: newLat, lon: newLon })
              },
            } : undefined}
          >
            {p.label && <Popup>{p.label}</Popup>}
          </Marker>
        ))}
      </MapContainer>
      </div>
      {resizable && <MapResizeHandle resize={resize} />}
      {editable && hint && (
        <p className="mt-1 text-xs text-ink/50">
          {markers.length > 0 ? 'Click the map or drag the pin to adjust the location.' : "Click the map to set this sketch's location."}
        </p>
      )}
    </div>
  )
}
