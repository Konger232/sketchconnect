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

const flushing = new Map() // sketchId -> the flush running now

/**
 * Send every waiting save for this sketch, in order. Throws on the first
 * that fails. Only one flush runs per sketch: a second call (Done while the
 * connection comes back) waits for it, then sends whatever is still left, so
 * a save never runs twice.
 */
export function flushPending(sketchId) {
  const running = flushing.get(sketchId)
  if (running) return running.catch(() => {}).then(() => flushPending(sketchId))
  const saves = waiting.get(sketchId)
  if (!saves || saves.size === 0) return Promise.resolve()
  const flush = (async () => {
    for (const [key, run] of [...saves]) {
      await run()
      // A newer save with the same key may have replaced this one meanwhile.
      if (saves.get(key) === run) saves.delete(key)
    }
  })().finally(() => flushing.delete(sketchId))
  flushing.set(sketchId, flush)
  return flush
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    for (const id of waiting.keys()) flushPending(id).catch(() => {})
  })
}
