import axios from 'axios'
import { supabase } from './supabaseClient'
import { registerPaints } from '../data/paints'

// One axios instance for every call to the FastAPI middle server. The
// Supabase session's JWT is attached to every request (design doc,
// Section 3, Auth: "Every request from React to the middle server carries
// this token").
// No connection: offline, a request that never reached the server, or one
// that timed out (November 29, 2026). Capture keeps what is not saved and
// sends it on Done or when the connection returns.
export const OFFLINE_MESSAGE = "No connection. Your changes are kept on this screen. Tap Done again when you're back online."

export function isOffline(err) {
  return !navigator.onLine || Boolean(err && !err.response)
}

// The message for a failed save: offline, the server's own reason, or the
// fallback.
export function saveErrorMessage(err, fallback) {
  if (isOffline(err)) return OFFLINE_MESSAGE
  return err?.response?.data?.detail || fallback
}

export const api = axios.create({
  // Falls back to whatever hostname the page itself was loaded from --
  // localhost on the dev machine, or its LAN IP when opened from another
  // device (e.g. a phone on the same Wi-Fi, via Vite's "Network:" URL) --
  // so this doesn't need to be hardcoded per-device. VITE_API_URL in .env
  // still wins when set explicitly.
  baseURL: import.meta.env.VITE_API_URL || `http://${window.location.hostname}:8000`,
})

// A request on a weak phone signal can hang for minutes. Give up after a
// while, so the sketcher hears "No connection" and can try again: 45
// seconds, or 3 minutes for one carrying files (November 29, 2026).
api.interceptors.request.use((config) => {
  if (config.timeout == null || config.timeout === 0) config.timeout = config.data instanceof FormData ? 180000 : 45000
  return config
})

// The same GET already on its way: share it rather than send it twice (React
// runs effects twice in development, and two parts of a page can ask for the
// same thing at once). Requests that can be cancelled are left alone.
const inflight = new Map()
const sendGet = api.get.bind(api)
api.get = (url, config = {}) => {
  if (config.signal || config.responseType) return sendGet(url, config)
  const key = `${url}?${JSON.stringify(config.params || {})}`
  if (inflight.has(key)) return inflight.get(key)
  const request = sendGet(url, config).finally(() => inflight.delete(key))
  inflight.set(key, request)
  return request
}

api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// The paint library (design doc, item 46): any palette or library the API
// returns joins the paint list, so paintById finds paints sketchers added.
api.interceptors.response.use((res) => {
  const d = res?.data
  if (d && typeof d === 'object') {
    if (Array.isArray(d.palette_paints)) registerPaints(d.palette_paints)
    if (Array.isArray(d.library)) registerPaints(d.library)
  }
  return res
})
