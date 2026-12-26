import { projectIcon } from './project-icon.js'
import { TreeRepo, type ProjectIcon } from '@pitter/protocol'
import { visibilityOptions } from './visibility-options.js'
import type { TreeLink, WindowsShell } from '@pitter/protocol'
import { isWorktreeName } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { TerminalQuickCommand, type TerminalQuickChange } from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

export type OrcaRepo = {
  repoIcon?: ProjectIcon
  badgeColor?: string
  setupPolicy?: 'ask' | 'skip-by-default' | 'run-by-default'
  worktreeBaseRef?: string
  id: string
  name: string
  path: string
  hidden: boolean
  folderOnly?: true
  groupId?: string
}
export type OrcaProjectGroup = { id: string; name: string; parentId?: string }
export type OrcaWorktree = {
  baseRef?: string
  id: string
  repoId: string
  branch: string
  path: string
  isMain: boolean
  displayName?: string
  /** 부모 워크트리. orca가 지워진 부모와 순환을 걸러 준다. */
  parentId?: string
  pinned?: true
  /** 연결한 이슈와 PR 가운데 주소를 아는 것. */
  links?: TreeLink[]
}
export type OrcaTerminal = {
  paneKey?: string
  handle: string
  worktreeId: string
  title: string
  paneTitle?: string
  live: boolean
}

const RepoListShape = z
  .object({
    repos: z.array(
      z
        .object({
          id: z.string(),
          path: z.string(),
          displayName: z.string().optional(),
          kind: z.enum(['folder', 'git']).optional(),
          // 숨긴 시각. 숨기지 않은 저장소에는 없다.
          hiddenAt: z.number().nullish(),
          projectGroupId: z.string().nullish(),
        })
        .passthrough(),
    ),
  })
  .passthrough()

const LinkShape = z
  .object({
    provider: z.string(),
    type: z.enum(['issue', 'pr', 'mr']),
    number: z.number(),
    title: z.string().nullish(),
    url: z.string().nullish(),
    identifier: z.string().nullish(),
    linearIdentifier: z.string().nullish(),
    jiraIdentifier: z.string().nullish(),
  })
  .passthrough()

const WorktreeListShape = z
  .object({
    worktrees: z.array(
      z
        .object({
          id: z.string(),
          repoId: z.string(),
          path: z.string(),
          branch: z.string(),
          isMainWorktree: z.boolean(),
          displayName: z.string().optional(),
          isArchived: z.boolean().optional(),
          parentWorktreeId: z.string().nullish(),
          isPinned: z.boolean().optional(),
          linkedItems: z.array(LinkShape).nullish(),
          // linkedItems가 없던 옛 orca는 하나만 준다.
          linkedWorkItem: LinkShape.nullish(),
        })
        .passthrough(),
    ),
    truncated: z.boolean().optional(),
  })
  .passthrough()

const ProjectGroupListShape = z
  .object({
    groups: z.array(z.object({ id: z.string(), name: z.string(), parentGroupId: z.string().nullish() }).passthrough()),
  })
  .passthrough()

const TerminalListShape = z
  .object({
    terminals: z.array(
      z
        .object({
          handle: z.string(),
          worktreeId: z.string(),
          title: z.string().nullish(),
          paneTitle: z.string().nullish(),
          tabId: z.string().nullish(),
          leafId: z.string().nullish(),
          verdict: z.string().optional(),
          connected: z.boolean().optional(),
        })
        .passthrough(),
    ),
    truncated: z.boolean().optional(),
  })
  .passthrough()

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? ''

export function parseRepos(result: unknown): OrcaRepo[] {
  return expectShape('repo.list', result, RepoListShape).repos.map((r) => {
    const icon = projectIcon(r.repoIcon)
    if (icon?.type === 'image') delete icon.label
    const badge = TreeRepo.shape.badgeColor.safeParse(r.badgeColor)
    const policy = z
      .object({ setupRunPolicy: z.enum(['ask', 'run-by-default', 'skip-by-default']) })
      .safeParse(r.hookSettings)
    return {
      ...(icon ? { repoIcon: icon } : {}),
      ...(badge.success && badge.data ? { badgeColor: badge.data } : {}),
      ...(policy.success ? { setupPolicy: policy.data.setupRunPolicy } : {}),
      id: r.id,
      ...(typeof r.worktreeBaseRef === 'string' && isWorktreeName(r.worktreeBaseRef)
        ? { worktreeBaseRef: r.worktreeBaseRef.replace(/^refs\/(heads|remotes)\//, '') }
        : {}),
      name: r.displayName || baseName(r.path),
      path: r.path,
      ...(r.kind === 'folder' ? { folderOnly: true as const } : {}),
      hidden: typeof r.hiddenAt === 'number',
      ...(r.projectGroupId ? { groupId: r.projectGroupId } : {}),
    }
  })
}

export function parseProjectGroups(result: unknown): OrcaProjectGroup[] {
  return expectShape('projectGroup.list', result, ProjectGroupListShape).groups.map((g) => ({
    id: g.id,
    name: g.name,
    ...(g.parentGroupId ? { parentId: g.parentGroupId } : {}),
  }))
}

function linksOf(items: z.infer<typeof LinkShape>[]): TreeLink[] {
  const links = new Map<string, TreeLink>()
  for (const i of items) {
    if (!i.url || !/^https?:/.test(i.url)) continue
    const mark = i.type === 'mr' ? '!' : '#'
    links.set(i.url, {
      kind: i.type === 'issue' ? 'issue' : 'pr',
      key: i.identifier || i.linearIdentifier || i.jiraIdentifier || `${mark}${i.number}`,
      url: i.url,
      ...(i.title ? { title: i.title } : {}),
    })
  }
  return [...links.values()]
}

export function parseWorktrees(result: unknown): { worktrees: OrcaWorktree[]; truncated: boolean } {
  const parsed = expectShape('worktree.list', result, WorktreeListShape)
  return {
    truncated: parsed.truncated ?? false,
    worktrees: parsed.worktrees
      .filter((w) => !w.isArchived)
      .map((w) => ({ w, links: linksOf(w.linkedItems ?? (w.linkedWorkItem ? [w.linkedWorkItem] : [])) }))
      .map(({ w, links }) => ({
        id: w.id,
        repoId: w.repoId,
        branch: w.branch.replace(/^refs\/heads\//, ''),
        path: w.path,
        ...(typeof w.baseRef === 'string' && isWorktreeName(w.baseRef)
          ? { baseRef: w.baseRef.replace(/^refs\/(heads|remotes)\//, '') }
          : {}),
        isMain: w.isMainWorktree,
        ...(w.displayName ? { displayName: w.displayName } : {}),
        ...(w.parentWorktreeId ? { parentId: w.parentWorktreeId } : {}),
        ...(w.isPinned ? { pinned: true as const } : {}),
        ...(links.length ? { links } : {}),
      })),
  }
}

export function parseTerminalsPage(result: unknown): { terminals: OrcaTerminal[]; truncated: boolean } {
  const parsed = expectShape('terminal.list', result, TerminalListShape)
  return {
    truncated: parsed.truncated ?? false,
    terminals: parsed.terminals.map((t) => ({
      handle: t.handle,
      ...(t.tabId && !t.tabId.includes(':') && t.leafId ? { paneKey: t.tabId + ':' + t.leafId } : {}),
      worktreeId: t.worktreeId,
      title: t.title ?? '',
      ...(t.paneTitle ? { paneTitle: t.paneTitle } : {}),
      live: isLive(t),
    })),
  }
}

export const parseTerminals = (result: unknown): OrcaTerminal[] => parseTerminalsPage(result).terminals

const Any = z.unknown()

export async function listRepos(conn: OrcaConnection): Promise<OrcaRepo[]> {
  return parseRepos(await callOrca(conn, 'repo.list', {}, Any, visibilityOptions))
}

/** 워크트리 id가 그 저장소의 것인가. id는 `저장소 id::경로`다. */
export const inRepo = (worktreeId: string, repoId: string): boolean => worktreeId.startsWith(`${repoId}::`)

export async function listProjectGroups(conn: OrcaConnection): Promise<OrcaProjectGroup[]> {
  return parseProjectGroups(await callOrca(conn, 'projectGroup.list', undefined, Any))
}

export async function listWorktrees(conn: OrcaConnection, repoId?: string) {
  return parseWorktrees(
    await callOrca(
      conn,
      'worktree.list',
      { ...(repoId ? { repo: `id:${repoId}` } : {}), limit: 1000 },
      Any,
      visibilityOptions,
    ),
  )
}

/** 목록과 orca가 그것을 잘랐는지. */
export async function listTerminalsPage(conn: OrcaConnection) {
  return parseTerminalsPage(
    await callOrca(conn, 'terminal.list', { limit: 1000, includePreview: false, includeVisualLayouts: false }, Any),
  )
}

export async function listTerminals(conn: OrcaConnection): Promise<OrcaTerminal[]> {
  return (await listTerminalsPage(conn)).terminals
}

const CreateShape = z.object({ terminal: z.object({ handle: z.string() }).passthrough() }).passthrough()

export async function createTerminal(
  conn: OrcaConnection,
  worktreeId: string,
  title?: string,
  command?: string,
  shell?: WindowsShell,
) {
  // 기기 기본값보다 워크트리의 실행 위치가 우선한다. SSH와 WSL 전용 작업 공간에는 호환되지 않는 셸을 보내지 않는다.
  if (shell) {
    const { shells } = await callOrca(
      conn,
      'session.tabs.terminalShellChoices',
      { worktree: 'id:' + worktreeId },
      z.object({ shells: z.array(z.string()) }),
    )
    if (!shells.includes(shell === 'pwsh.exe' ? 'powershell.exe' : shell)) shell = undefined
  }
  const r = await callOrca(
    conn,
    'terminal.create',
    {
      worktree: `id:${worktreeId}`,
      ...(title ? { title } : {}),
      ...(command ? { command } : {}),
      ...(shell ? { shell } : {}),
    },
    CreateShape,
  )
  return { handle: r.terminal.handle }
}

const CreateTabShape = z
  .object({ tab: z.object({ terminal: z.string().min(1), leafId: z.string().min(1) }).passthrough() })
  .passthrough()
const LeavesShape = z
  .object({ terminals: z.array(z.object({ handle: z.string(), leafId: z.string().nullish() }).passthrough()) })
  .passthrough()

/**
 * 정한 폴더에서 터미널을 연다. 페어링한 화면의 terminal.create는 cwd를 받고도 쓰지 않아 폰이 쓰는 호출로 만든다.
 * 그 답의 핸들은 목록에 나오는 핸들과 다르므로(둘 다 같은 터미널을 가리킨다) 목록의 것을 찾아 준다.
 */
export async function createTerminalAt(conn: OrcaConnection, worktreeId: string, cwd: string) {
  const worktree = `id:${worktreeId}`
  const { tab } = await callOrca(
    conn,
    'session.tabs.createTerminal',
    { worktree, cwd, activate: false, select: false, clientMutationId: randomUUID() },
    CreateTabShape,
  )
  for (let i = 0; i < 10; i++) {
    const list = { worktree, limit: 1000, includePreview: false, includeVisualLayouts: false }
    // 이미 만들었으므로 목록을 못 읽었다고 실패로 알리지 않는다.
    const r = await callOrca(conn, 'terminal.list', list, LeavesShape).catch(() => undefined)
    const listed = r?.terminals.find((t) => t.leafId === tab.leafId)
    if (listed) return { handle: listed.handle }
    await new Promise((done) => setTimeout(done, 200))
  }
  return { handle: tab.terminal }
}

const SendShape = z.object({ send: z.object({ accepted: z.boolean() }).passthrough() }).passthrough()

export type InputClient = { id: string; type: 'desktop' | 'mobile' }

/** 키 입력을 그대로 보낸다(enter 없이). 폰 크기 동안에는 orca가 입력권을 폰 client로 넘긴다. 거절되면 OrcaRpcError. */
export async function sendInput(
  conn: OrcaConnection,
  handle: string,
  text: string,
  client: InputClient,
): Promise<void> {
  const r = await callOrca(conn, 'terminal.send', { terminal: handle, text, enter: false, client }, SendShape)
  if (!r.send.accepted) throw new OrcaRpcError('terminal.send', 'input_rejected', JSON.stringify(r.send))
}

const ViewportShape = z.object({ updated: z.boolean().optional(), applied: z.boolean().optional() }).passthrough()

export async function updateViewport(
  conn: OrcaConnection,
  handle: string,
  cols: number,
  rows: number,
  clientId: string,
) {
  return await callOrca(
    conn,
    'terminal.updateViewport',
    { terminal: handle, client: { id: clientId, type: 'desktop' }, viewport: { cols, rows } },
    ViewportShape,
  )
}

/** 탭 제목은 유지한다. 빈 문자열을 보내면 해당 칸의 자동 제목으로 돌아간다. */
export async function setPaneTitle(conn: OrcaConnection, handle: string, title: string) {
  const result = await callOrca(
    conn,
    'terminal.setPaneTitle',
    { terminal: handle, title: title.trim() },
    z.object({ paneTitle: z.object({ handle: z.literal(handle), title: z.string().nullable() }) }),
  )
  return result.paneTitle.title
}

// 셸 입력으로 보내면 실행 중인 프로그램에 전달되므로 화면 전용 RPC를 사용한다.
export async function changeTerminalBuffer(conn: OrcaConnection, handle: string, action: 'clear' | 'reset') {
  const terminal = z.literal(handle)
  if (action === 'clear') {
    await callOrca(
      conn,
      'terminal.clearBuffer',
      { terminal: handle },
      z.object({ clear: z.object({ handle: terminal, cleared: z.literal(true) }) }),
    )
  } else {
    await callOrca(
      conn,
      'terminal.resetInputModes',
      { terminal: handle },
      z.object({ reset: z.object({ handle: terminal, reset: z.literal(true) }) }),
    )
  }
}

export async function closeTerminal(conn: OrcaConnection, handle: string): Promise<void> {
  await callOrca(conn, 'terminal.close', { terminal: handle }, Any)
}

/**
 * orca와 같은 기준으로 살아 있는 터미널인지 본다. verdict가 있으면 exited만 끝난 것이다
 * (unverifiable은 살아 있다고 본다). orca 1.4.295처럼 verdict가 없으면 connected가 false일 때만 끝난 것으로 본다.
 */
function isLive(t: { verdict?: string | undefined; connected?: boolean | undefined }): boolean {
  if (t.verdict !== undefined) return t.verdict !== 'exited'
  return t.connected !== false
}

const ResizeShape = z
  .object({
    terminal: z
      .object({ cols: z.number(), rows: z.number(), mode: z.enum(['mobile-fit', 'desktop-fit']) })
      .passthrough(),
  })
  .passthrough()

/**
 * 폰 크기로 줄이거나(`mobile-fit`) 되돌린다(`restore`). orca는 페어링한 기기 단위로 폰 크기를 들고 있어
 * clientId는 페어링이 없을 때만 쓰인다(Pitter 서버는 페어링 하나).
 */
export async function resizeForClient(
  conn: OrcaConnection,
  handle: string,
  clientId: string,
  size: { cols: number; rows: number } | 'restore',
): Promise<{ mode: 'mobile-fit' | 'desktop-fit'; cols: number; rows: number }> {
  const params =
    size === 'restore'
      ? { terminal: handle, mode: 'restore', clientId }
      : { terminal: handle, mode: 'mobile-fit', cols: size.cols, rows: size.rows, clientId }
  const r = await callOrca(conn, 'terminal.resizeForClient', params, ResizeShape)
  return { mode: r.terminal.mode, cols: r.terminal.cols, rows: r.terminal.rows }
}

/** 서버가 발급한 전용 이름으로만 비서의 독립 저장소를 준비한다. 사용자 프로젝트를 재사용하지 않는다. */
export async function assistantWorktree(conn: OrcaConnection, name: string): Promise<string> {
  if (!/^krill-assistant-[0-9a-f-]{36}$/.test(name)) throw new Error('비서 저장소 이름이 올바르지 않습니다.')
  const { parentPath } = await callOrca(
    conn,
    'repo.defaultCreateParent',
    undefined,
    z.object({ parentPath: z.string().min(1) }),
  )
  const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/$/, '')
  const find = async () => (await listRepos(conn)).find((r) => normalize(r.path) === normalize(parentPath) + '/' + name)
  let repo = await find()
  if (!repo) {
    await callOrca(conn, 'repo.create', { parentPath, name, kind: 'git' }, Any)
    repo = await find()
  }
  if (!repo) throw new Error('비서 전용 저장소를 찾을 수 없습니다.')
  if (!repo.hidden) await callOrca(conn, 'repo.setHidden', { repo: 'id:' + repo.id, hidden: true }, Any)
  const { worktrees } = await listWorktrees(conn, repo.id)
  const main = worktrees.find((w) => w.repoId === repo.id && w.isMain)
  if (!main) throw new Error('비서 전용 워크트리를 찾을 수 없습니다.')
  return main.id
}

const QuickItem = z.object({
  id: z.string(),
  label: z.string(),
  scope: z
    .union([z.object({ type: z.literal('global') }), z.object({ type: z.literal('repo'), repoId: z.string() })])
    .optional(),
  action: z.enum(['agent-prompt', 'terminal-command']).optional(),
  command: z.string().optional(),
  appendEnter: z.boolean().optional(),
  agent: z.string().optional(),
  prompt: z.string().optional(),
})
export const QuickList = z
  .object({ terminalQuickCommands: z.array(QuickItem) })
  .transform(({ terminalQuickCommands }) =>
    terminalQuickCommands.map((c) => ({
      id: c.id,
      value: {
        label: c.label,
        ...(c.scope?.type === 'repo' ? { repoId: c.scope.repoId } : {}),
        ...(c.action === 'agent-prompt'
          ? { kind: 'agent', agent: c.agent, text: c.prompt }
          : { kind: 'shell', text: c.command, enter: c.appendEnter ?? true }),
      },
    })),
  )
  .pipe(z.array(z.object({ id: z.string(), value: TerminalQuickCommand })))

const quickOptions = {
  capabilities: [
    'terminal.quick-commands.v1',
    'terminal.quick-commands.long-prompts.v1',
    'terminal.quick-commands.large-lists.v1',
  ],
}

/** 목록 전체를 덮어쓰지 않는다. 편집을 시작한 뒤 바뀌거나 사라진 항목도 보호한다. */
export async function quickCommands(conn: OrcaConnection, add?: TerminalQuickCommand, change?: TerminalQuickChange) {
  const read = () => callOrca(conn, 'settings.getTerminalQuickCommands', undefined, QuickList, quickOptions)
  const id = change?.id ?? 'quick-command-' + randomUUID()
  if (change) {
    const previous = (await read()).find((item) => item.id === id)
    if (!previous || !isDeepStrictEqual(previous.value, change.before)) throw new Error('빠른 명령이 변경되었습니다.')
  }
  const next = change ? change.after : add
  const mutation = next
    ? {
        type: 'upsert',
        command: {
          id,
          label: next.label,
          scope: next.repoId ? { type: 'repo', repoId: next.repoId } : { type: 'global' },
          ...(next.kind === 'agent'
            ? { action: 'agent-prompt', agent: next.agent, prompt: next.text }
            : { command: next.text, appendEnter: next.enter }),
        },
      }
    : { type: 'delete', id }
  const items =
    add || change
      ? await callOrca(conn, 'settings.updateTerminalQuickCommands', { mutation }, QuickList, quickOptions)
      : await read()
  if (add || change) {
    const saved = items.find((item) => item.id === id)
    if (next ? !isDeepStrictEqual(saved?.value, next) : saved) throw new Error('저장된 빠른 명령을 확인할 수 없습니다.')
  }
  return items.map((item) => ({ ...item.value, id: item.id }))
}
