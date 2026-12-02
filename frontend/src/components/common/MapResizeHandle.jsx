import { useEffect, useRef, useState } from 'react'
import { useMap } from 'react-leaflet'

/**
 * Drag a map box taller or shorter (December 2, 2026): every map in the
 * app (LocationMap, SketchListMapView). The bar under the map takes a mouse,
 * a finger, or the arrow keys. The height lasts while the page is open.
 *
 *   const resize = useMapResize()
 *   <MapContainer ref-less style={resize.style} …><resize.Fit /></MapContainer>
 *   <MapResizeHandle resize={resize} />
 *   <div ref={resize.box}> around the MapContainer (to measure where it starts)
 */
const MIN = 160
const STEP = 40

export function useMapResize() {
  const box = useRef(null)
  const [height, setHeight] = useState(null) // px, once dragged
  const max = () => Math.max(MIN, Math.round(window.innerHeight * 0.85))
  const clamp = (h) => Math.min(max(), Math.max(MIN, Math.round(h)))
  const current = () => height ?? box.current?.getBoundingClientRect().height ?? 300
  return {
    box,
    height,
    style: height ? { height } : undefined,
    set: (h) => setHeight(clamp(h)),
    current,
  }
}

// Inside a MapContainer: Leaflet redraws its tiles for the new size.
export function MapFit({ height }) {
  const map = useMap()
  useEffect(() => { map.invalidateSize() }, [height, map])
  return null
}

export default function MapResizeHandle({ resize }) {
  const start = useRef(null)
  function down(e) {
    e.preventDefault()
    start.current = { y: e.clientY, h: resize.current() }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e) {
    if (!start.current) return
    resize.set(start.current.h + e.clientY - start.current.y)
  }
  function up() { start.current = null }
  function key(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); resize.set(resize.current() + STEP) }
    if (e.key === 'ArrowUp') { e.preventDefault(); resize.set(resize.current() - STEP) }
  }
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Drag to make the map taller or shorter"
      title="Drag to resize the map"
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      className="group flex h-4 w-full cursor-ns-resize touch-none select-none items-center justify-center focus:outline-none"
    >
      <span className="h-1 w-10 rounded-full bg-current opacity-30 group-hover:opacity-60 group-focus-visible:opacity-80" />
    </div>
  )
}
