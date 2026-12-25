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
import { isDaemonTerminal } from '../hosts/daemon-links.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?)$/i

/** 터미널에 끌어 놓거나 붙인 파일을 그 기기에 올리고 경로를 준다. 화면이 그 경로를 입력한다. */
export function mountTerminalFileRoutes(app: Hono, hosts: HostsService): void {
  // 끝내기 전에 묻기 위해 도는 프로그램이 있는지 본다. 데몬은 아직 알려 주지 않는다.
  app.get('/api/v1/hosts/:id/terminal-running', async (c) => {
    const terminalId = c.req.query('id')
    if (!terminalId) return c.json({ code: 'bad_request', message: '터미널 id가 필요하다.' } satisfies ApiError, 400)
    if (isDaemonTerminal(terminalId)) return c.json({ state: 'unknown' } satisfies TerminalRunning)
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
    if (!body.success || isDaemonTerminal(body.data.terminalId))
      return c.json({ code: 'bad_request', message: '이 터미널의 이름은 바꿀 수 없다.' } satisfies ApiError, 400)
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
      onError: (c) => c.json({ code: 'bad_request', message: '파일 하나는 50MB까지다.' } satisfies ApiError, 413),
    }),
    async (c) => {
      const [id, raw, worktree] = [c.req.param('id'), c.req.query('name'), c.req.query('worktree')]
      if (!raw) return c.json({ code: 'bad_request', message: '파일 이름이 필요하다.' } satisfies ApiError, 400)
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
              message: '이 터미널의 워크트리를 찾지 못해 파일을 올릴 수 없다.',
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
