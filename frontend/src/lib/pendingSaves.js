import { isOffline } from './api'

/**
 * Saves that could not reach the server, kept until they do (November 29,
 * 2026): a voice note, a bookmark, a thumb. Each save has a key; a newer
 * save with the same key replaces the waiting one. Capture's Done sends
 * them (flushPending), and so does the connection coming back.
 *
 * Kept in memory for this visit only: closing the app loses them.
 */
const waiting = new Map() // sketchId -> Map(key -> run)

/** Run a save. Kept for later when there is no connection; throws either way. */
export async function trySave(sketchId, key, run) {
  try {
    const result = await run()
    waiting.get(sketchId)?.delete(key)
    return result
  } catch (err) {
    if (isOffline(err)) {
      if (!waiting.has(sketchId)) waiting.set(sketchId, new Map())
      waiting.get(sketchId).set(key, run)
    } else {
      waiting.get(sketchId)?.delete(key)
    }
    throw err
  }
}

/** Send every waiting save for this sketch, in order. Throws on the first that fails. */
export async function flushPending(sketchId) {
  const saves = waiting.get(sketchId)
  if (!saves) return
  for (const [key, run] of [...saves]) {
    await run()
    saves.delete(key)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    for (const id of waiting.keys()) flushPending(id).catch(() => {})
  })
}
