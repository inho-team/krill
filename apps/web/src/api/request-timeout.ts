export const REQUEST_MS = 30_000
export const MAIL_MS = 10 * 60_000
const LONG_MS = 5 * 60_000

// Allow remote setup, transfers, emulator boot, repository operations and dictation
// to finish or return their own RPC errors. Never automatically retry a timed-out write.
const slowHostActions = new Set([
  'daemon',
  'daemon/update',
  'cli',
  'computer',
  'terminal-files',
  'agent-message',
  'speech/start',
  'speech/finish',
  'git/commit-draft',
  'git/resolve',
  'git/discard',
  'files/read',
  'files/search',
  'files/write',
  'cleanup-rules/preview',
  'device-tools',
  'project-preferences/action/models',
  'project-preferences/integrations',
  'project-preferences/fork-sync',
])
const slowRoutes = new Set([
  'hosts/local',
  'files',
  'calendar/connect',
  'channels/draft',
  'knowledge/ask',
  'video/check',
])

function deadline(path: string, method?: string): number {
  const route = path.split('?', 1)[0]!.slice('/api/v1/'.length)
  const action = /^hosts\/[^/]+\/(.+)$/.exec(route)?.[1]
  if (action) {
    // CLI updates can take 15 minutes, usage refreshes ten, and Git hooks five.
    if (action === 'cli-updates' || action === 'usage/history') return 20 * 60_000
    if (action === 'git/action' || action === 'speech/download') return 10 * 60_000
    if (slowHostActions.has(action) || /^(worktrees|review)(\/|$)|^devices\/[^/]+\/open$/.test(action)) return LONG_MS
    return REQUEST_MS
  }
  // IMAP sign-in and multipart reads can span several commands with a five-minute idle timeout.
  if (/^mail\/(accounts(\/[^/]+)?|messages\/[^/]+)$/.test(route)) return MAIL_MS
  if (/^browser\/pages\/[^/]+\/pick$/.test(route)) return 20 * 60_000
  if (route === 'knowledge/reindex' || route === 'knowledge/folder') return 10 * 60_000
  if (
    slowRoutes.has(route) ||
    (route === 'hosts' && method === 'POST') ||
    /^connections\/[^/]+\/(files\/)?open$/.test(route) ||
    /^browser\/import(\/|$)/.test(route) ||
    /^knowledge\/topics\/[^/]+\/sources$/.test(route)
  )
    return LONG_MS
  return REQUEST_MS
}

export async function withDeadline<T>(
  path: string,
  init: RequestInit,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(deadline(path, init.method))
  const caller = init.signal
  if (!caller || caller.aborted) return run(caller ?? timeout)
  if (typeof AbortSignal.any === 'function') return run(AbortSignal.any([caller, timeout]))

  // Older mobile browsers support timeout but lack any. Keep cancellation through body reads.
  const controller = new AbortController()
  const cancel = () => controller.abort(caller.reason)
  const expire = () => controller.abort(timeout.reason)
  caller.addEventListener('abort', cancel)
  timeout.addEventListener('abort', expire)
  try {
    return await run(controller.signal)
  } finally {
    caller.removeEventListener('abort', cancel)
    timeout.removeEventListener('abort', expire)
  }
}
