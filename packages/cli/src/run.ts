import {
  CLI_SESSION_STATUSES,
  CliTicket,
  parseTicketKey,
  TICKET_KEY_PREFIX,
  TICKET_STATUSES,
  type CliTicketCreate,
  type CliTicketUpdate,
  type TicketStatus,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, bodyText, flat, HelpAsked, json, text, UsageError } from './args.js'
import { browser } from './browser.js'
import { call, CliError, connectionFile, isWaiting } from './client.js'
import { capture } from './capture.js'
import { computer } from './computer.js'
import { design } from './design.js'
import { install, update } from './install.js'
import { host, session, worktree } from './lookup.js'
import { close, read, send, start, stop, wait } from './messages.js'
import { task } from './tasks.js'
import { terminal } from './terminals.js'
import { scene } from './scene.js'
import { video } from './video.js'
import { tool, type Exec } from './tools.js'
import { skillGuide, skillNames } from './skills.js'

export type Io = {
  out(s: string): void
  err(s: string): void
  /** Standard error is a terminal. */
  tty?: boolean
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
  /** The program that runs the command (Electron started as Node). */
  runtime: string
  /** The folder the command was called from. */
  cwd: string
  stdin(): Promise<string>
  uuid(): string
  now(): number
  fetch: typeof fetch
  /** How to start tool programs. If absent, they start as child processes. */
  exec?: Exec
}

const isHelp = (s: string | undefined) => s === '--help' || s === '-h'

export const USAGE = `Usage:
  pitter ticket list [--status ${TICKET_STATUSES.join('|')}] [--json]
  pitter ticket show PIT-12 [--json]
  pitter ticket create --title "title" [--body-file file|-] [--json]
  pitter ticket update PIT-12 [--status status] [--link "PR #52"] [--json]
  pitter host list [--json]
  pitter worktree list [--host device] [--repo repository] [--json]
  pitter worktree current [--json]
  pitter session list [--host device] [--worktree ID] [--status ${CLI_SESSION_STATUSES.join('|')}] [--json]
  pitter session show <session ID> [--host device] [--json]
  pitter session start (--agent claude | --member memberID) --worktree ID --body-file file|- [--host device] [--retry requestID] [--json]
  pitter session send <session ID> --body-file file|- [--host device] [--retry requestID] [--json]
  pitter session wait <request ID> [--timeout seconds] [--host device] [--json]
  pitter session read <session ID> [--limit count] [--host device] [--json]
  pitter session stop <session ID> [--host device] [--json]
  pitter session close <session ID> [--stop] [--host device] [--json]
  pitter task start --agent agent --title title --body-file file|- [--worktree ID | --new name [--from worktreeID] [--base branch]]
                   [--model model [--effort effort]] [--host device] [--retry requestID] [--json]
  pitter task list [--all] [--json]
  pitter task show <task ID> [--json]
  pitter task wait <task ID> [--timeout seconds] [--json]
  pitter task send <task ID> --body-file file|- [--retry requestID] [--json]
  pitter task drop <task ID> [--json]
  pitter task stop <task ID> [--json]
  pitter task close <task ID> [--json]
  pitter task retry <task ID> [--agent agent] [--model model [--effort effort]] [--body-file file|-]
                   [--retry requestID] [--json]   (--retry continues the same request when its result is unknown)
  pitter terminal list [--host device] [--worktree ID] [--json]
  pitter terminal create --worktree ID [--title title] [--command command] [--host device] [--retry requestID] [--json]
  pitter terminal read <terminal ID> [--limit lines] [--screen] [--host device] [--json]
  pitter terminal send <terminal ID> (--text text [--enter] | --enter | --interrupt) [--host device] [--json]
  pitter terminal close <terminal ID> [--host device] [--json]
  pitter browser create --name "name" [--ticket PIT-12] [--login example.com] [--json]
  pitter browser list [--ticket PIT-12] [--json]
  pitter browser run <space> [--file file|-]
  pitter browser login <space> example.com [--json]
  pitter browser handoff <space> --reason "reason" [--json]
  pitter browser wait <space> [--timeout seconds] [--json]
  pitter browser finish <space> [--keep] [--json]
  pitter computer apps [--host device] [--json]
  pitter computer use --app app --reason "reason" [--host device] [--json]
  pitter computer open --app app [--host device] [--json]
  pitter computer windows --app app [--host device] [--json]
  pitter computer read --app app [--window ID] [--find text] [--element number] [--shot] [--host device] [--json]
  pitter computer wait --app app (--text text | --enabled text | --title text) [--window ID] [--timeout seconds] [--host device] [--json]
  pitter computer click --app app (--element number | --at x,y) [--button right|middle] [--count 2|3] [--with key]
  pitter computer action --app app --element number --name name
  pitter computer set --app app --element number (the value comes from standard input)
  pitter computer type --app app [--element number] (the text comes from standard input)
  pitter computer paste --app app (the text comes from standard input)
  pitter computer key --app app --key CmdOrCtrl+A
  pitter computer scroll --app app (--element number | --at x,y) --to up|down|left|right [--pages count]
  pitter computer drag --app app (--from number --to number | --from-at x,y --to-at x,y)
                      click through drag also accept [--window ID] [--front --reason "reason"] [--host device] [--json]
  pitter video status [--json]
  pitter video schema [kind] [--json]
  pitter video check <episode.json> [--audio folder] [--deep] [--json]
  pitter video frame <episode.json> --at time --out file.png [--audio folder] [--final] [--json]
  pitter video draft <episode.json> [--json]
  pitter video model <model.sculta> [--out file.glb] [--json]
  pitter video render <episode.json> [--out file.mp4] [--audio folder] [--final] [--wait [--timeout seconds]] [--json]
  pitter video split <episode.json> --take recording.wav [--wait [--timeout seconds]] [--json]
  pitter video jobs [--json]
  pitter video show <job ID> [--json]
  pitter video wait <job ID> [--timeout seconds] [--json]
  pitter video cancel <job ID> [--json]
  pitter scene list [--json]
  pitter scene save <folder> [--json]
  pitter scene shot <scene> [--view x,z,direction[,height[,angle]]] [--version version] [--out file.png] [--json]
  pitter scene pull <scene> [--to folder] [--version version] [--json]
  pitter design check <address> [--size 1440x900,390x844] [--wait-for target] [--design file] [--rule rule,…]
                      [--against result.json] [--out folder] [--json]
  pitter design check --space <space> --page p1 [same options]
  pitter capture screens [--json]
  pitter capture shot <screen> [--size 1440x900] [--lang ko|en] [--skin name] [--theme dark|light]
    [--steps file.json] [--out file.png|folder] [--json]
  pitter capture menu app|tray|page [--lang ko|en] [--json]
  pitter tool list [--json]
  pitter tool show <name> [--json]
  pitter tool save <folder> [--json]
  pitter tool pull <name> [--to folder] [--force] [--json]
  pitter tool run <name> [--timeout seconds] [-- arguments…]
  pitter skills list
  pitter skills get <name>
  pitter update (only for a command installed on another device)
`

/** Session commands whose subcommand decides the exit code. The rest are lookups (lookup). */
const MESSAGES = new Map(Object.entries({ start, send, wait, read, stop, close }))

/** Commands that only work on the computer that has the app. */
const LOCAL = new Map(
  Object.entries({
    browser: { name: 'Browser', run: browser },
    video: { name: 'Video', run: video },
    scene: { name: '3D scene', run: scene },
    design: { name: 'UI check', run: design },
    capture: { name: 'capture', run: capture },
  }),
)

const One = z.object({ ticket: CliTicket })
const Many = z.object({ tickets: z.array(CliTicket) })

const line = (t: CliTicket) => `${t.key}  ${t.status}  ${flat(t.title)}  ${t.assignee ?? 'unassigned'}\n`

const detail = (t: CliTicket) =>
  [
    `${t.key}  ${flat(t.title)}`,
    `Status: ${t.status}`,
    `Assignee: ${t.assignee ?? 'unassigned'}`,
    ...(t.tag ? [`Tag: ${flat(t.tag)}`] : []),
    ...(t.link ? [`Link: ${flat(t.link)}`] : []),
    ...(t.body ? ['', t.body] : []),
  ].join('\n') + '\n'

function status(s: string | undefined): TicketStatus | undefined {
  if (s === undefined) return undefined
  const found = TICKET_STATUSES.find((x) => x === s)
  if (!found) throw new UsageError(`Unknown status: ${s}`)
  return found
}

export function key(s: string): string {
  const n = parseTicketKey(s)
  if (n === undefined) throw new UsageError(`Not a ticket key: ${s}`)
  return `${TICKET_KEY_PREFIX}-${n}`
}

async function ticket(command: string | undefined, argv: string[], io: Io): Promise<void> {
  const show = (asJson: boolean | undefined, t: CliTicket, human: (t: CliTicket) => string) =>
    io.out(asJson ? `${JSON.stringify({ ticket: t })}\n` : human(t))
  switch (command) {
    case 'list': {
      const { values } = args(argv, { status: text, json }, 0)
      const only = status(values.status)
      const r = await call(io, 'GET', `/tickets${only ? `?status=${only}` : ''}`, Many)
      if (values.json) io.out(`${JSON.stringify(r)}\n`)
      else io.out(r.tickets.map(line).join('') || 'No tickets.\n')
      return
    }
    case 'show': {
      const { values, positionals } = args(argv, { json }, 1)
      const r = await call(io, 'GET', `/tickets/${key(positionals[0]!)}`, One)
      return show(values.json, r.ticket, detail)
    }
    case 'create': {
      const { values } = args(argv, { title: text, 'body-file': text, json }, 0)
      if (!values.title?.trim()) throw new UsageError('--title is required.')
      const path = values['body-file']
      const input: CliTicketCreate = {
        title: values.title,
        ...(path === undefined
          ? {}
          : { body: await bodyText(path, io, 'The body is empty, so no ticket was created.') }),
      }
      return show(values.json, (await call(io, 'POST', '/tickets', One, input)).ticket, line)
    }
    case 'update': {
      const { values, positionals } = args(argv, { status: text, link: text, json }, 1)
      const to = status(values.status)
      if (to === undefined && values.link === undefined) throw new UsageError('--status or --link is required.')
      const patch: CliTicketUpdate = {
        ...(to === undefined ? {} : { status: to }),
        ...(values.link === undefined ? {} : { link: values.link }),
      }
      const r = await call(io, 'PATCH', `/tickets/${key(positionals[0]!)}`, One, patch)
      return show(values.json, r.ticket, line)
    }
    default:
      throw new UsageError(`Unknown ticket command: ${command ?? '(none)'}`)
  }
}

function skills(command: string | undefined, argv: string[], io: Io): void {
  if (command === 'list') {
    args(argv, {}, 0)
    io.out(skillNames().join('\n') + '\n')
    return
  }
  if (command !== 'get') throw new UsageError(`Unknown skill command: ${command ?? '(none)'}`)
  const name = args(argv, {}, 1).positionals[0]!
  const guide = skillGuide(name)
  if (guide === undefined) throw new UsageError(`Unknown skill: ${name}`)
  io.out(guide)
}

/** The pitter command. 0 success, 1 failed to run (for design check, also when it found errors), 2 incorrect use, 3 waiting for the user's answer or the user is using the browser space. tool run gives the exit code of the tool. */
export async function run(argv: string[], io: Io): Promise<number> {
  const [group, command, ...rest] = argv
  try {
    if (isHelp(group) || isHelp(command)) throw new HelpAsked()
    if (group === 'install') return await install(argv.slice(1), io)
    if (group === 'update') return await update(argv.slice(1), io)
    const message = group === 'session' ? MESSAGES.get(command ?? '') : undefined
    if (message) return await message(rest, io)
    if (group === 'task') return await task(command, rest, io)
    if (group === 'terminal') return await terminal(command, rest, io)
    if (group === 'tool') return await tool(command, rest, io, io.exec)
    if (group === 'computer') return await computer(command, rest, io)
    const local = LOCAL.get(group ?? '')
    if (local) {
      if (connectionFile(io))
        throw new CliError(`${local.name} commands work only on the computer that has the Pitter app.`)
      return await local.run(command, rest, io)
    }
    if (group === 'ticket') await ticket(command, rest, io)
    else if (group === 'host') await host(command, rest, io)
    else if (group === 'worktree') await worktree(command, rest, io)
    else if (group === 'session') await session(command, rest, io)
    else if (group === 'skills') skills(command, rest, io)
    else throw new UsageError(group ? `Unknown command: ${group}` : 'A command is required.')
    return 0
  } catch (e) {
    if (e instanceof HelpAsked) {
      io.out(USAGE)
      return 0
    }
    if (e instanceof UsageError) {
      io.err(`${e.message}\n${USAGE}`)
      return 2
    }
    if (e instanceof CliError) {
      io.err(`${flat(e.message)}\n`)
      return isWaiting(e.code) ? 3 : 1
    }
    throw e
  }
}
