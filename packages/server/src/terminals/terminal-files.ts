import { TERMINAL_IMAGE_MAX_BYTES } from '@pitter/orca-client'
import {
  ATTACH_MAX_BYTES,
  RenameTerminal,
  type ApiError,
  type TerminalFile,
  type TerminalRunning,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { safeName } from '../shared/safe-name.js'
import { isPitterTerminal } from '../shared/terminal-id.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?)$/i

/** Uploads files dropped or pasted into a terminal to that device and returns the paths. The screen types those paths. */
export function mountTerminalFileRoutes(app: Hono, hosts: HostsService): void {
  // Checks for a running program so it can ask before closing. The daemon does not report this yet.
  app.get('/api/v1/hosts/:id/terminal-running', async (c) => {
    const terminalId = c.req.query('id')
    if (!terminalId)
      return c.json({ code: 'bad_request', message: 'A terminal id is required.' } satisfies ApiError, 400)
    if (isPitterTerminal(terminalId)) return c.json({ state: 'unknown' } satisfies TerminalRunning)
    try {
      const { conn, files } = hosts.terminalFilesFor(c.req.param('id'))
      return c.json((await files.running(conn, terminalId)) satisfies TerminalRunning)
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.post('/api/v1/hosts/:id/terminal-title', async (c) => {
    const body = RenameTerminal.safeParse(await c.req.json().catch(() => null))
    if (!body.success || isPitterTerminal(body.data.terminalId))
      return c.json({ code: 'bad_request', message: 'This terminal cannot be renamed.' } satisfies ApiError, 400)
    try {
      const { conn, files } = hosts.terminalFilesFor(c.req.param('id'))
      await files.rename(conn, body.data.terminalId, body.data.title)
      return c.json({ ok: true })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.post(
    '/api/v1/hosts/:id/terminal-files',
    bodyLimit({
      maxSize: ATTACH_MAX_BYTES,
      onError: (c) =>
        c.json({ code: 'bad_request', message: 'A single file can be up to 50 MB.' } satisfies ApiError, 413),
    }),
    async (c) => {
      const [id, raw, worktree] = [c.req.param('id'), c.req.query('name'), c.req.query('worktree')]
      if (!raw) return c.json({ code: 'bad_request', message: 'A file name is required.' } satisfies ApiError, 400)
      const name = safeName(raw)
      const bytes = Buffer.from(await c.req.arrayBuffer())
      try {
        const { conn, files } = hosts.terminalFilesFor(id)
        if (IMAGE.test(name) && bytes.length <= TERMINAL_IMAGE_MAX_BYTES)
          return c.json({ path: await files.image(conn, name, bytes) } satisfies TerminalFile)
        const root = worktree && (await hosts.worktrees(id)).worktrees.find((w) => w.id === worktree)?.path
        if (!worktree || !root)
          return c.json(
            {
              code: 'bad_request',
              message: "The file cannot be uploaded because this terminal's worktree was not found.",
            } satisfies ApiError,
            400,
          )
        const path = `${root.replace(/[\\/]+$/, '')}/${await files.drop(conn, worktree, name, bytes)}`
        return c.json({
          path: /^[A-Za-z]:|^\\\\/.test(root) ? path.replaceAll('/', '\\') : path,
        } satisfies TerminalFile)
      } catch (e) {
        const { status, body } = toApiError(e)
        return c.json(body, status)
      }
    },
  )
}
