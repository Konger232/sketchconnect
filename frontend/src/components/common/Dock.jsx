import { useSheetDrag } from '../../lib/useSheetDrag'

/**
 * The panel under a photo on a phone (December 3, 2026), the way Instagram's
 * editor does it: it sits in the page's flow, so the photo above it shrinks
 * to fit as it is dragged up and fills the screen again as it is dragged
 * down. On a computer it is the ordinary right-hand panel.
 *
 * Use it inside a SketchModal with `fill` (the photo stage takes the rest):
 *
 *   const [open, setOpen] = useState(false)
 *   <SketchModal fill …>
 *     <div className="relative flex min-h-0 flex-1 flex-col">…photo…</div>
 *     <Dock open={open} setOpen={setOpen} head={<ToolRow …/>} footer={<div className="sc-footer">…</div>}>
 *       …what folds away…
 *     </Dock>
 *
 *   head     always shown, under the handle (a tool row, a title)
 *   footer   always shown, at the bottom (the action buttons)
 *   children folded away with the dock on a phone
 *   keep     px of photo always left above the dock
 *   label    what the handle opens, for screen readers
 *
 * Drag the handle (or tap it) to open, resize or fold. Uses useSheetDrag.
 */
const HEADER = 44 // SketchModal's header on a phone

export default function Dock({
  open, setOpen, head = null, footer = null, children, className = '', keep = 160, label = 'the panel',
}) {
  const dock = useSheetDrag(open, setOpen, '.sc-dock-head, .sc-dock-foot',
    { maxHeight: () => window.innerHeight - HEADER - keep })
  return (
    <div ref={dock.ref} style={dock.style}
      className={`sc-panel sc-dock ${open && !dock.className ? 'max-md:h-[var(--dock-open-h)]' : ''} ${dock.className} ${className}`}>
      <button type="button" className="sc-sheet-handle touch-none" {...dock.handleProps}
        aria-label={open ? `Fold ${label} down` : `Open ${label}`} aria-expanded={open}>
        <span />
      </button>
      {head && <div className="sc-dock-head shrink-0">{head}</div>}
      <div className={`flex min-h-0 flex-1 flex-col ${open ? '' : 'max-md:hidden'}`}>{children}</div>
      {footer && <div className="sc-dock-foot shrink-0 md:mt-auto">{footer}</div>}
    </div>
  )
}
