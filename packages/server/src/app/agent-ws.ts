import type { HeldFiles } from '../agents/agent-files.js'
import type { AgentRelay } from '../agents/agent-relay.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { TeamsService } from '../teams/teams.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { composeFirstMessage, type ClientMessage } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import {
  workspaceSkills,
  agentCommands,
  agentPermissionModes,
  olderAgentPage,
  readToolOutput,
} from '@pitter/orca-client'
import { withCalls } from './calls.js'
import { sendWithFiles, startSession } from '../agents/agent-files.js'

export type AgentWsOptions = {
  pickWrites: Map<string, Promise<void>>
  rememberCodex(): boolean
  hosts: HostsService
  agents: AgentRelay
  watcher: AgentStatusWatcher
  teams: TeamsService
  deps: OrcaDeps
  files: HeldFiles
}

type AgentMessage = Extract<ClientMessage, { type: `agent.${string}` }>
type AgentTarget = ReturnType<typeof agentTarget>
function agentTarget(opts: AgentWsOptions, hostId: string) {
  return { hostId, conn: opts.hosts.connection(hostId), capabilities: opts.hosts.capabilities(hostId) }
}

function rememberChoice(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  sessionId: string,
  model?: string,
  effort?: string,
) {
  const { send } = viewer
  const { conn } = target
  if ((!model && !effort) || !opts.rememberCodex()) return
  const host = target.hostId
  const previous = opts.pickWrites.get(host) ?? Promise.resolve()
  const write = previous
    .then(async () => {
      if (
        !opts.rememberCodex() ||
        opts.teams.assistant.matches(host, sessionId) ||
        opts.teams.snapshot().members.some((m) => m.session?.hostId === host && m.session.sessionId === sessionId)
      )
        return
      if (!model) {
        const { current } = await opts.deps.agentOptions(conn, sessionId)
        if (current.effort !== effort || !current.model) return
        model = current.model
      }
      await opts.deps.rememberCodexPicks(conn, sessionId, model, effort)
    })
    .catch(() =>
      send({
        v: 1,
        type: 'error',
        code: 'settings_write_failed',
        message: '현재 대화에 적용했지만 다음 Codex 채팅을 위한 선택을 기기에 저장하지 못했습니다.',
      }),
    )
    .finally(() => {
      if (opts.pickWrites.get(host) === write) opts.pickWrites.delete(host)
    })
  opts.pickWrites.set(host, write)
}
async function startTerminal(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.startTerminal' }>,
) {
  const { conn, capabilities } = target
  const { send } = viewer

  if (!capabilities.includes('agent.launch.v2') || !capabilities.includes('agent.launch.surface.v1'))
    throw new Error('이 기기는 에이전트 실행 위치를 지정할 수 없습니다. 채팅을 선택하거나 Orca를 업데이트하세요.')
  if (!(await opts.deps.listAgents(conn)).includes(a.agent))
    throw new Error('이 기기에서 사용할 수 없는 에이전트입니다.')
  const { handle, warning } = await opts.deps.startTerminalAgent(conn, a.worktreeId, a.agent)
  send({
    v: 1,
    type: 'agent.terminalOpened',
    reqId: a.reqId,
    hostId: a.hostId,
    terminalId: handle,
    ...(warning ? { warning } : {}),
  })
  return
}
async function resumeTerminal(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.forkTerminal' | 'agent.terminal' }>,
) {
  const { conn } = target
  const { send } = viewer

  const summary = opts.watcher.find(a.hostId, a.sessionId)
  if (!summary?.worktreeId) throw new Error(`agent.terminal: 세션의 워크트리를 모른다: ${a.sessionId}`)
  const provider = await opts.deps.agentProviderSession(conn, a.sessionId)
  if (!provider) throw new Error('agent.terminal: orca가 이 세션의 provider 세션 id를 주지 않았다')
  const command = resumeCommand(summary.agent, provider.id, a.type === 'agent.forkTerminal')
  if (!command) throw new Error(`agent.terminal: ${summary.agent}는 터미널로 이어 갈 수 없다`)
  const { handle } = await opts.deps.createTerminal(conn, summary.worktreeId, summary.agent, command)
  send({ v: 1, type: 'agent.terminalOpened', reqId: a.reqId, hostId: a.hostId, terminalId: handle })
  return
}

/** 사용자가 @로 부른 팀과 팀원의 정보를 글에 붙인다. */
function calling(
  opts: AgentWsOptions,
  text: string,
  place?: { hostId: string; worktreeId: string },
  self?: { hostId: string; sessionId: string },
) {
  return withCalls(text, {
    people: opts.teams.snapshot(),
    place,
    ...(self ? { self } : {}),
    open: (hostId, sessionId) => !!opts.watcher.find(hostId, sessionId),
  })
}

async function startAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<
    AgentMessage,
    {
      type:
        | 'agent.assistant'
        | 'agent.create'
        | 'agent.launchTerminal'
        | 'agent.startTerminal'
        | 'agent.forkTerminal'
        | 'agent.terminal'
    }
  >,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.assistant': {
      if (!opts.hosts.summaries().some((h) => h.id === a.hostId && h.isLocal && h.state === 'connected'))
        throw new Error('비서는 연결된 로컬 기기에서만 시작할 수 있습니다.')
      const main = await opts.teams.assistant.start(async (name) => {
        const worktreeId = await opts.deps.assistantWorktree(conn, name)
        const first = {
          worktreeId,
          ...opts.teams.assistant.first(calling(opts, a.text)),
          ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
        }
        const { sessionId, fence } = await startSession(opts.deps, target, first, opts.files.take(a.files))
        opts.agents.setFence(a.hostId, sessionId, fence)
        return { hostId: a.hostId, worktreeId, sessionId }
      })
      send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId: a.hostId, sessionId: main.sessionId })
      return
    }
    case 'agent.create': {
      // 팀원으로 시작하면 지시문과 성격을 첫 메시지 앞에 붙인다. 메인 대화가 열려 있으면 맡은 일로 적는다.
      const member = a.memberId ? opts.teams.member(a.memberId) : undefined
      const first = {
        worktreeId: a.worktreeId,
        agent: a.agent,
        text: member ? composeFirstMessage(member, calling(opts, a.text, a)) : calling(opts, a.text, a),
        ...(a.model ? { model: a.model } : {}),
        ...(a.effort ? { effort: a.effort } : {}),
        ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
      }
      const { sessionId, fence } = await startSession(opts.deps, target, first, opts.files.take(a.files))
      send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId: a.hostId, sessionId })
      opts.agents.setFence(a.hostId, sessionId, fence)
      if (!member && a.agent === 'codex') rememberChoice(opts, viewer, target, sessionId, a.model, a.effort)
      if (member) {
        const made = { hostId: a.hostId, worktreeId: a.worktreeId, sessionId }
        const main = opts.teams.member(member.id).session
        if (main && opts.watcher.find(main.hostId, main.sessionId)) opts.teams.addWork(member.id, made)
        else opts.teams.bindSession(member.id, made)
      }
      return
    }
    case 'agent.launchTerminal': {
      if (!opts.watcher.available(a.hostId).includes(a.agent))
        throw new Error('이 기기에서 사용할 수 없는 에이전트입니다.')
      const result = await opts.deps.launchTerminalAgent(conn, capabilities, a)
      send({ v: 1, type: 'agent.terminalLaunched', reqId: a.reqId, hostId: a.hostId, ...result })
      return
    }
    case 'agent.startTerminal':
      return startTerminal(opts, viewer, target, a)
    case 'agent.forkTerminal':
    case 'agent.terminal':
      return resumeTerminal(opts, viewer, target, a)
  }
}

async function readAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.toolOutput' | 'agent.skills' | 'agent.commands' | 'agent.older' }>,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.toolOutput': {
      const output = capabilities.includes('agent-session.item-detail.v1')
        ? await readToolOutput(conn, a.sessionId, a.itemId, a.revision)
        : null
      send({
        v: 1,
        type: 'agent.toolResult',
        reqId: a.reqId,
        hostId: a.hostId,
        sessionId: a.sessionId,
        itemId: a.itemId,
        revision: a.revision,
        output,
      })
      return
    }
    case 'agent.skills': {
      const catalog = await workspaceSkills(conn, a.worktreeId, a.agent)
      send({ ...a, type: 'agent.skillsResult', catalog })
      return
    }
    case 'agent.commands': {
      const catalog = await agentCommands(conn, a.sessionId)
      send({
        v: 1,
        type: 'agent.commandsResult',
        reqId: a.reqId,
        hostId: a.hostId,
        sessionId: a.sessionId,
        catalog,
      })
      return
    }
    case 'agent.older': {
      const page = await opts.agents.older(viewer, a.hostId, a.sessionId, a.cursor.epoch, () =>
        olderAgentPage(conn, a.sessionId, a.cursor),
      )
      send({ v: 1, type: 'agent.olderPage', hostId: a.hostId, sessionId: a.sessionId, reqId: a.reqId, ...page })
      return
    }
  }
}

async function configureAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<AgentMessage, { type: 'agent.options' | 'agent.setOption' }>,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.options': {
      if (a.sessionId) {
        const { models, current } = await opts.deps.agentOptions(conn, a.sessionId)
        // 지금 권한을 알려 주지 않는 채팅에서는 고를 수도 없다.
        const permissionModes = current.permissionMode && a.agent ? agentPermissionModes(a.agent, capabilities) : []
        send({ v: 1, type: 'agent.optionsResult', reqId: a.reqId, models, current, permissionModes })
      } else {
        if (!a.agent) throw new Error('agent.options: sessionId 또는 agent가 필요하다')
        const permissionModes = agentPermissionModes(a.agent, capabilities)
        // 비서는 첫 말을 보낼 때 워크트리가 생기므로 그 전에는 모델 목록이 없다.
        const models = a.worktreeId ? await opts.deps.agentModelCatalog(conn, a.agent, a.worktreeId) : []
        send({ v: 1, type: 'agent.optionsResult', reqId: a.reqId, models, current: {}, permissionModes })
      }
      return
    }
    case 'agent.setOption':
      await opts.deps.setAgentOption(conn, a.sessionId, opts.agents.state(a.hostId, a.sessionId).fence, a.key, a.value)
      if (a.key !== 'permissionMode' && opts.watcher.find(a.hostId, a.sessionId)?.agent === 'codex')
        rememberChoice(
          opts,
          viewer,
          target,
          a.sessionId,
          a.key === 'model' ? a.value : undefined,
          a.key === 'effort' ? a.value : undefined,
        )
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
  }
}

export async function handleAgent(opts: AgentWsOptions, viewer: Viewer, m: ClientMessage) {
  if (!m.type.startsWith('agent.')) return
  const a = m as AgentMessage
  const target = agentTarget(opts, a.hostId)
  switch (a.type) {
    case 'agent.assistant':
    case 'agent.create':
    case 'agent.launchTerminal':
    case 'agent.startTerminal':
    case 'agent.forkTerminal':
    case 'agent.terminal':
      return startAgent(opts, viewer, target, a)
    case 'agent.toolOutput':
    case 'agent.skills':
    case 'agent.commands':
    case 'agent.older':
      return readAgent(opts, viewer, target, a)
    case 'agent.options':
    case 'agent.setOption':
      return configureAgent(opts, viewer, target, a)
    default:
      return controlAgent(opts, viewer, target, a)
  }
}

async function controlAgent(
  opts: AgentWsOptions,
  viewer: Viewer,
  target: AgentTarget,
  a: Extract<
    AgentMessage,
    {
      type:
        | 'agent.attach'
        | 'agent.detach'
        | 'agent.send'
        | 'agent.stop'
        | 'agent.approve'
        | 'agent.answer'
        | 'agent.queue'
        | 'agent.close'
    }
  >,
) {
  const { send } = viewer
  const { conn, capabilities } = target
  switch (a.type) {
    case 'agent.attach':
      await opts.agents.attach(viewer, a.hostId, a.sessionId, a.promptSuggestions)
      return
    case 'agent.detach':
      opts.agents.detach(viewer, a.hostId, a.sessionId)
      return
    case 'agent.send':
      await sendWithFiles(
        opts.deps,
        opts.agents,
        target,
        a.sessionId,
        calling(opts, a.text, opts.watcher.find(a.hostId, a.sessionId), a),
        opts.files.take(a.files),
        !a.immediate,
      )
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.stop': {
      const st = opts.agents.state(a.hostId, a.sessionId)
      await opts.deps.stopAgent(conn, a.sessionId, st.fence, {
        ...(st.turnId ? { turnId: st.turnId } : {}),
        conversationStop: capabilities.includes('agent-session.conversation-stop.v1'),
      })
      return
    }
    case 'agent.approve':
      await opts.deps.respondApproval(conn, a.sessionId, opts.agents.state(a.hostId, a.sessionId).fence, {
        itemId: a.itemId,
        revision: a.revision,
        optionId: a.optionId,
      })
      if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.answer':
      await opts.deps.respondQuestion(
        conn,
        a.sessionId,
        opts.agents.state(a.hostId, a.sessionId).fence,
        { itemId: a.itemId, revision: a.revision, answers: a.answers },
        { structured: capabilities.includes('agent-session.question-answers.v1') },
      )
      send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.queue':
      await opts.agents.changeQueue(
        a.hostId,
        a.sessionId,
        a.action.op === 'edit'
          ? { ...a.action, text: calling(opts, a.action.text, opts.watcher.find(a.hostId, a.sessionId), a) }
          : a.action,
      )
      send({ v: 1, type: 'agent.done', reqId: a.reqId })
      return
    case 'agent.close':
      if (opts.teams.assistant.matches(a.hostId, a.sessionId))
        throw new Error('비서 메인 세션은 닫을 수 없습니다. 탭만 닫으세요.')
      opts.agents.detach(viewer, a.hostId, a.sessionId)
      await opts.deps.closeAgentSession(conn, a.sessionId)
      return
  }
}

/** provider 세션 id로 CLI 이어가기 명령을 만든다(orca의 터미널로 보기와 같은 방식). */
export function resumeCommand(agent: string, providerId: string, fork = false): string | undefined {
  if (!/^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,199}$/.test(providerId)) return undefined
  if (fork) {
    if (agent === 'codex') return `codex fork ${providerId}`
    if (agent === 'claude' || agent === 'grok') return `${agent} --resume ${providerId} --fork-session`
    return undefined
  }
  if (agent === 'claude') return `claude --resume ${providerId}`
  if (agent === 'codex') return `codex resume ${providerId}`
  return undefined
}
