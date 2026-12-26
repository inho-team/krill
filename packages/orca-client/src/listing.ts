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
  /** Parent worktree. orca filters out deleted parents and cycles. */
  parentId?: string
  pinned?: true
  /** Linked issues and PRs whose address is known. */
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
          // When it was hidden. Absent for repositories that are not hidden.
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
          // Older orca versions without linkedItems give only one.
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

/** Whether a worktree id belongs to that repository. The id is `repository id::path`. */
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

/** The list, and whether orca truncated it. */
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
  // The worktree's execution location takes precedence over the device default. No incompatible shell is sent to SSH and WSL-only workspaces.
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
 * Opens a terminal in the given folder. terminal.create from a paired screen accepts cwd but ignores it, so this uses the call the phone uses.
 * The handle in that answer differs from the one in the list (both refer to the same terminal), so the one from the list is looked up and returned.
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
    // It is already created, so failing to read the list is not reported as a failure.
    const r = await callOrca(conn, 'terminal.list', list, LeavesShape).catch(() => undefined)
    const listed = r?.terminals.find((t) => t.leafId === tab.leafId)
    if (listed) return { handle: listed.handle }
    await new Promise((done) => setTimeout(done, 200))
  }
  return { handle: tab.terminal }
}

const SendShape = z.object({ send: z.object({ accepted: z.boolean() }).passthrough() }).passthrough()

export type InputClient = { id: string; type: 'desktop' | 'mobile' }

/** Sends key input as is (without enter). While at phone size, orca hands input control to the phone client. OrcaRpcError if refused. */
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

/** Keeps the tab title. Sending an empty string returns the pane to its automatic title. */
export async function setPaneTitle(conn: OrcaConnection, handle: string, title: string) {
  const result = await callOrca(
    conn,
    'terminal.setPaneTitle',
    { terminal: handle, title: title.trim() },
    z.object({ paneTitle: z.object({ handle: z.literal(handle), title: z.string().nullable() }) }),
  )
  return result.paneTitle.title
}

// Sent as shell input it would reach the running program, so a screen-only RPC is used.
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
 * Decides whether a terminal is alive by the same rule as orca. With a verdict, only exited means finished
 * (unverifiable counts as alive). Without a verdict, as in orca 1.4.295, it is finished only when connected is false.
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
 * Shrinks to phone size (`mobile-fit`) or restores (`restore`). orca keeps the phone size per paired device,
 * so clientId is used only without a pairing (the Pitter server has one pairing).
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

/** Prepares the assistant's own repository only under a dedicated name issued by the server. User projects are not reused. */
export async function assistantWorktree(conn: OrcaConnection, name: string): Promise<string> {
  if (!/^krill-assistant-[0-9a-f-]{36}$/.test(name)) throw new Error('Invalid assistant repository name.')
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
  if (!repo) throw new Error('The assistant repository was not found.')
  if (!repo.hidden) await callOrca(conn, 'repo.setHidden', { repo: 'id:' + repo.id, hidden: true }, Any)
  const { worktrees } = await listWorktrees(conn, repo.id)
  const main = worktrees.find((w) => w.repoId === repo.id && w.isMain)
  if (!main) throw new Error('The assistant worktree was not found.')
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

/** Does not overwrite the whole list. Entries that changed or disappeared since editing began are protected too. */
export async function quickCommands(conn: OrcaConnection, add?: TerminalQuickCommand, change?: TerminalQuickChange) {
  const read = () => callOrca(conn, 'settings.getTerminalQuickCommands', undefined, QuickList, quickOptions)
  const id = change?.id ?? 'quick-command-' + randomUUID()
  if (change) {
    const previous = (await read()).find((item) => item.id === id)
    if (!previous || !isDeepStrictEqual(previous.value, change.before))
      throw new Error('The quick command has changed.')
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
    if (next ? !isDeepStrictEqual(saved?.value, next) : saved)
      throw new Error('Cannot confirm the saved quick command.')
  }
  return items.map((item) => ({ ...item.value, id: item.id }))
}
