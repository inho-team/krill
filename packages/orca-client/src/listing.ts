import { visibilityOptions } from './visibility-options.js'
import type { TreeLink, WindowsShell } from '@pitter/protocol'
import { isWorktreeName } from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

export type OrcaRepo = {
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
export type OrcaTerminal = { handle: string; worktreeId: string; title: string; live: boolean }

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
          verdict: z.string().optional(),
          connected: z.boolean().optional(),
        })
        .passthrough(),
    ),
    truncated: z.boolean().optional(),
  })
  .passthrough()

const baseName = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').split('/').at(-1) ?? p

export function parseRepos(result: unknown): OrcaRepo[] {
  return expectShape('repo.list', result, RepoListShape).repos.map((r) => {
    const policy = z
      .object({ setupRunPolicy: z.enum(['ask', 'run-by-default', 'skip-by-default']) })
      .safeParse(r.hookSettings)
    return {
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
      worktreeId: t.worktreeId,
      title: t.title ?? '',
      live: isLive(t),
    })),
  }
}

export const parseTerminals = (result: unknown): OrcaTerminal[] => parseTerminalsPage(result).terminals

const Any = z.unknown()

export async function listRepos(conn: OrcaConnection): Promise<OrcaRepo[]> {
  return parseRepos(await callOrca(conn, 'repo.list', {}, Any, visibilityOptions))
}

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
 * clientId는 페어링이 없을 때만 쓰인다(krill 서버는 페어링 하나).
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
