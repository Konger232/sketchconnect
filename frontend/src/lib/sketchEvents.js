import { useSyncExternalStore } from 'react'

/**
 * "The sketcher's sketches changed": a counter that goes up whenever a
 * sketch is created, edited or deleted in a modal (CreateSketch,
 * EditSketch). Pages that list sketches (LoggedInHome, ProfilePage,
 * SearchPage) refetch when it changes.
 *
 * Why this is needed: those pages stay mounted under the modal (the
 * backgroundLocation overlay in App.jsx). Closing the modal goes back in
 * history to the same entry, so location.key doesn't change and the list
 * would keep showing what it had before the modal opened.
 */
let version = 0
const listeners = new Set()

export function notifySketchesChanged() {
  version += 1
  listeners.forEach((listener) => listener())
}

// Coming back to the app counts as a change (December 8, 2026): a sketch
// edited on the phone shows on the computer as soon as that tab or window
// is looked at again. A tab shown again, or a window focused again, after
// more than 2 seconds away bumps the version once. No polling while away.
const AWAY_MS = 2000
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  let awaySince = null
  const away = () => { if (awaySince == null) awaySince = Date.now() }
  const back = () => {
    if (awaySince == null) return
    const gone = Date.now() - awaySince
    awaySince = null
    if (gone > AWAY_MS) notifySketchesChanged()
  }
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? away() : back()))
  window.addEventListener('blur', away)
  window.addEventListener('focus', back)
}

export function useSketchesVersion() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => version,
  )
}
