import { useEffect, useRef, useState } from 'react'

/**
 * A row of section names that sticks under the header once the page has
 * scrolled past `afterRef` (the sketch page's photos), like a listing page
 * (December 8, 2026). The section being read is underlined; a tap scrolls
 * to it. On a phone the row scrolls sideways: fades and a › at the edges
 * show there is more.
 *
 *   items     [{ id, label }]: id is the element id of the section's start
 *   afterRef  the element to scroll past before the row shows
 */
export default function SectionNav({ items: all, afterRef }) {
  const key = all.map((it) => `${it.id}:${it.label}`).join('|')
  const allRef = useRef(all)
  allRef.current = all
  // Only the sections on the page (a visitor may see no notes, say).
  const [items, setItems] = useState([])
  const [shown, setShown] = useState(false)
  const [active, setActive] = useState(items[0]?.id)
  const [top, setTop] = useState(0)
  const [edges, setEdges] = useState({ left: false, right: false })
  const barRef = useRef(null)
  const rowRef = useRef(null)

  const headerHeight = () => document.querySelector('header')?.getBoundingClientRect().height || 0

  // Show the row, and find the section being read, as the page scrolls.
  useEffect(() => {
    let frame = null
    function update() {
      frame = null
      const head = headerHeight()
      setTop(head)
      const present = allRef.current.filter((it) => document.getElementById(it.id))
      setItems((prev) => (prev.map((i) => i.id + i.label).join('|') === present.map((i) => i.id + i.label).join('|') ? prev : present))
      const after = afterRef.current?.getBoundingClientRect()
      setShown(Boolean(after) && after.bottom < head)
      const line = head + (barRef.current?.offsetHeight || 0) + 24
      let current = present[0]?.id
      for (const it of present) {
        const el = document.getElementById(it.id)
        if (el && el.getBoundingClientRect().top <= line) current = it.id
      }
      // At the very bottom, the last section is the one being read.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = present[present.length - 1]?.id
      setActive(current)
    }
    const schedule = () => { if (frame == null) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame != null) cancelAnimationFrame(frame)
    }
  }, [key, afterRef])

  // Which edges of the row have more names past them.
  function measure() {
    const row = rowRef.current
    if (!row) return
    setEdges({ left: row.scrollLeft > 2, right: row.scrollLeft + row.clientWidth < row.scrollWidth - 2 })
  }
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [items, shown])

  // Keep the current name in view in the row (the row only, not the page).
  useEffect(() => {
    const row = rowRef.current
    const tab = row?.querySelector(`[data-id="${active}"]`)
    if (!row || !tab) return
    const left = tab.offsetLeft - row.clientWidth / 2 + tab.offsetWidth / 2
    row.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }, [active])

  function go(id) {
    const el = document.getElementById(id)
    if (!el) return
    const offset = headerHeight() + (barRef.current?.offsetHeight || 0) + 8
    const y = id === items[0]?.id ? 0 : el.getBoundingClientRect().top + window.scrollY - offset
    window.scrollTo({ top: y, behavior: 'smooth' })
  }

  return (
    <nav ref={barRef} aria-label="Sections of this page" aria-hidden={!shown}
      className={`fixed inset-x-0 z-[90] border-b border-ink/10 bg-white transition-[transform,opacity] duration-200 ${shown ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'}`}
      style={{ top }}>
      <div className="relative mx-auto w-full px-5 md:px-10 lg:px-[60px]" style={{ maxWidth: 'var(--page-max-w)' }}>
        <div ref={rowRef} onScroll={measure} className="sc-noscrollbar flex items-end gap-6 overflow-x-auto md:gap-8">
          {items.map((it) => (
            <button key={it.id} type="button" data-id={it.id} tabIndex={shown ? 0 : -1}
              aria-current={active === it.id ? 'true' : undefined} aria-selected={active === it.id}
              onClick={() => go(it.id)} className="ed-tab shrink-0 whitespace-nowrap pb-0 pt-3">
              {it.label}
            </button>
          ))}
        </div>
        {/* More names past the edge: a fade, and a › to slide the row. */}
        {edges.left && (
          <>
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-white via-white/90 to-transparent" />
            <button type="button" tabIndex={shown ? 0 : -1} aria-label="Earlier sections"
              onClick={() => rowRef.current?.scrollBy({ left: -140, behavior: 'smooth' })}
              className="absolute inset-y-0 left-1 flex w-8 items-center justify-center text-xl leading-none text-ink/70">‹</button>
          </>
        )}
        {edges.right && (
          <>
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-gradient-to-l from-white via-white/90 to-transparent" />
            <button type="button" tabIndex={shown ? 0 : -1} aria-label="More sections"
              onClick={() => rowRef.current?.scrollBy({ left: 140, behavior: 'smooth' })}
              className="absolute inset-y-0 right-1 flex w-8 items-center justify-center text-xl leading-none text-ink/70">›</button>
          </>
        )}
      </div>
    </nav>
  )
}
