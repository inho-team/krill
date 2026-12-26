const SCHEME = 'pitter-mail:'
/** Longer addresses are not real links, and would only fill the confirmation. */
const MAX = 8192

/**
 * The address behind a link in a message. The server rewrites every link to pitter-mail:, so a click cannot open
 * anything by itself. The screen shows the address and asks first. Undefined when the link is not one of ours.
 */
export function mailLink(url: string): string | undefined {
  if (!url.startsWith(SCHEME) || url.length > MAX * 3) return undefined
  try {
    const to = decodeURIComponent(url.slice(SCHEME.length))
    return to.length <= MAX && /^(https?|mailto)$/.test(new URL(to).protocol.slice(0, -1)) ? to : undefined
  } catch {
    return undefined
  }
}
