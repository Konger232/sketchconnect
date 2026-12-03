import { useEffect } from 'react'

/**
 * Keep the phone's screen on while a sketcher works from the page (decided
 * December 3, 2026; design doc, item 58). A tester's phone locked every
 * 3 minutes while she looked between the photo and her sketchbook.
 *
 * The Screen Wake Lock API: iOS 18.4 and later (Safari and home screen),
 * Chrome, Edge, Firefox. The browser drops the lock when the page is hidden
 * (another app, the phone locked by hand), so it is asked for again when the
 * page comes back. A phone may refuse (low battery, Low Power Mode): the
 * page then behaves as before. Released when the page closes.
 */
export default function useWakeLock(on = true) {
  useEffect(() => {
    if (!on || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return undefined
    let lock = null
    let gone = false
    async function take() {
      if (gone || lock || document.visibilityState !== 'visible') return
      try {
        const got = await navigator.wakeLock.request('screen')
        if (gone) { got.release().catch(() => {}); return }
        lock = got
        lock.addEventListener('release', () => { lock = null })
      } catch {
        // Refused: the screen locks as the phone's setting says.
      }
    }
    function back() { if (document.visibilityState === 'visible') take() }
    take()
    document.addEventListener('visibilitychange', back)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', back)
      lock?.release().catch(() => {})
      lock = null
    }
  }, [on])
}
