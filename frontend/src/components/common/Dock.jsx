import { useSheetDrag } from '../../lib/useSheetDrag'

/**
 * The panel under a photo on a phone (December 3, 2026), the way Instagram's
 * editor does it: it sits in the page's flow, so what is above it shrinks
 * to fit as it is dragged up, and fills the screen again as it is dragged
 * down. On a computer it is an ordinary panel.
 *
 *   In a SketchModal with `fill` (Capture, Upload sketch): the photo stage
 *   takes the rest of the screen.
 *     <SketchModal fill …>
 *       <div className="relative flex min-h-0 flex-1 flex-col">…photo…</div>
 *       <Dock open={open} setOpen={setOpen} head={<ToolRow …/>} footer={…}>…</Dock>
 *
 *   In a FloatPanel, as its `dock` (Edit gear, Edit palette): the panel's
 *   body (the bag photo, the palette) scrolls in the room left above it.
 *     <FloatPanel dock={<Dock tone="light" …>…</Dock>} …>
 *
 *   head        always shown, under the handle (a tool row, a title)
 *   footer      always shown, at the bottom (the action buttons)
 *   children    folded away with the dock on a phone
 *   tone        'dark' (the Capture modals) or 'light' (the white panels)
 *   folded      what stays when folded, if not head and footer: a selector
 *               inside children (then children are not hidden: the caller
 *               hides the rest, e.g. with a class)
 *   keep        px always left above the dock
 *   top         px from the top of the screen to where the dock's room
 *               starts (the modal header; a FloatPanel's own top)
 *   label       what the handle opens, for screen readers
 *
 * Drag the handle (or tap it) to open, resize or fold. Uses useSheetDrag.
 */
const HEADER = 44 // SketchModal's header on a phone

export default function Dock({
  open, setOpen, head = null, footer = null, children, className = '', tone = 'dark',
  folded = null, keep = 160, top = HEADER, label = 'the panel',
}) {
  const dock = useSheetDrag(open, setOpen, folded || '.sc-dock-head, .sc-dock-foot',
    { maxHeight: () => window.innerHeight - (typeof top === 'function' ? top() : top) - keep })
  const base = tone === 'light' ? 'sc-dock sc-dock-light flex min-h-0 w-full shrink-0 flex-col' : 'sc-panel sc-dock'
  return (
    <div ref={dock.ref} style={dock.style}
      className={`${base} ${open && !dock.className ? 'max-md:h-[var(--dock-open-h)]' : ''} ${dock.className} ${className}`}>
      <button type="button" className="sc-sheet-handle touch-none" {...dock.handleProps}
        aria-label={open ? `Fold ${label} down` : `Open ${label}`} aria-expanded={open}>
        <span />
      </button>
      {head && <div className="sc-dock-head shrink-0">{head}</div>}
      <div className={`flex min-h-0 flex-1 flex-col ${open || folded ? '' : 'max-md:hidden'}`}>{children}</div>
      {footer && <div className="sc-dock-foot shrink-0 md:mt-auto">{footer}</div>}
    </div>
  )
}
