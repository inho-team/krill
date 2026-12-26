import type { BrowserError } from './browser-url.js'

/** HTTP status to answer for each error code. */
export const BROWSER_STATUS: Record<BrowserError['code'], 400 | 404 | 409 | 503> = {
  bad_url: 400,
  blocked_url: 400,
  page_closed: 404,
  space_closed: 404,
  limit_reached: 409,
  busy: 409,
  run_ended: 409,
  denied: 409,
  request_gone: 409,
  session_gone: 404,
  no_images: 409,
  elsewhere: 409,
  bad_request: 400,
  browser_unavailable: 503,
}
