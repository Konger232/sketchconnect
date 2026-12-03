import { useRef, useState } from 'react'

const HEADER = 44 // the modal's header on a phone (SketchModal, h-11)
const TOP_GAP = 8

/**
 * The phone's bottom sheet (.sc-sheet, under 768px) is dragged by its
 * handle: up to just under the modal's header for more room, or down to
 * the handle and the tabs. A tap on the handle still folds or opens it.
 * From 768px the panel is not a sheet, and nothing here applies.
 *
 *   const sheet = useSheetDrag(sheetOpen, setSheetOpen)
 *   <div ref={sheet.ref} className={`sc-panel sc-sheet ${sheet.className}`} style={sheet.style}>
 *     <button className="sc-sheet-handle" {...sheet.handleProps}>…   (no onClick of its own)
 *
 * Folded, the sheet keeps the handle and the element matching `folded`
 * (the tabs in Edit Sketch, the title in Edit gear).
 *
 * A dock (.sc-dock, Capture, December 3, 2026) is the same sheet in the
 * page's flow instead of over it: dragged up, the photo above shrinks to
 * fit, the way Instagram's editor does; dragged down, the photo fills the
 * screen again.
 */
export function useSheetDrag(open, setOpen, folded = '.sc-tabs', options = {}) {
  const ref = useRef(null)
  const drag = useRef(null)
  const dragged = useRef(false) // the last press was a drag, not a tap
  const [height, setHeight] = useState(null) // null: the CSS height
  const isPhone = () => window.innerWidth < 768

  // The folded height: the handle and the tabs (or `folded`).
  const minHeight = () => {
    const el = ref.current
    const handle = el?.querySelector('.sc-sheet-handle')?.offsetHeight || 24
    // Every element `folded` matches (a list such as '.a, .b' adds up).
    const tabs = el ? [...el.querySelectorAll(folded)].reduce((sum, x) => sum + x.offsetHeight, 0) : 0
    const pad = el ? parseFloat(getComputedStyle(el).paddingBottom) || 0 : 0
    return handle + tabs + pad
  }
  // options.maxHeight: a dock in the page's flow (Capture) stops short of
  // the header, so some photo always shows above it.
  const maxHeight = () => (options.maxHeight ? options.maxHeight() : window.innerHeight - HEADER - TOP_GAP)

  const handleProps = {
    onPointerDown(e) {
      if (!isPhone() || !ref.current) return
      drag.current = { y: e.clientY, h: ref.current.getBoundingClientRect().height, moved: false }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e) {
      const d = drag.current
      if (!d) return
      const dy = e.clientY - d.y
      if (!d.moved && Math.abs(dy) < 5) return
      d.moved = true
      if (!open) setOpen(true)
      setHeight(Math.max(minHeight(), Math.min(maxHeight(), d.h - dy)))
    },
    onPointerUp() {
      const d = drag.current
      drag.current = null
      dragged.current = Boolean(d?.moved)
      if (!d?.moved) return
      // Dropped near the bottom: folded to the handle and the tabs.
      if (height != null && height < minHeight() + 40) { setHeight(null); setOpen(false) }
    },
    // A tap folds or opens the sheet; a drag does not.
    onClick() {
      if (dragged.current) { dragged.current = false; return }
      setHeight(null)
      setOpen((v) => !v)
    },
  }

  return {
    ref,
    handleProps,
    className: height != null && open ? 'max-md:h-[var(--sheet-h)] max-md:!max-h-none' : '',
    style: height != null && open ? { '--sheet-h': `${height}px` } : undefined,
  }
}
