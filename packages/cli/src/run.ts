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
  /** 표준 오류가 터미널이다. */
  tty?: boolean
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
  /** 명령을 실행하는 프로그램(Node로 띄운 Electron). */
  runtime: string
  /** 명령을 부른 폴더. */
  cwd: string
  stdin(): Promise<string>
  uuid(): string
  now(): number
  fetch: typeof fetch
  /** 도구 프로그램을 띄우는 방법. 없으면 자식 프로세스로 띄운다. */
  exec?: Exec
}

const isHelp = (s: string | undefined) => s === '--help' || s === '-h'

export const USAGE = `사용법:
  pitter ticket list [--status ${TICKET_STATUSES.join('|')}] [--json]
  pitter ticket show PIT-12 [--json]
  pitter ticket create --title "제목" [--body-file 파일|-] [--json]
  pitter ticket update PIT-12 [--status 상태] [--link "PR #52"] [--json]
  pitter host list [--json]
  pitter worktree list [--host 기기] [--repo 저장소] [--json]
  pitter worktree current [--json]
  pitter session list [--host 기기] [--worktree ID] [--status ${CLI_SESSION_STATUSES.join('|')}] [--json]
  pitter session show <세션 ID> [--host 기기] [--json]
  pitter session start (--agent claude | --member 팀원ID) --worktree ID --body-file 파일|- [--host 기기] [--retry 요청ID] [--json]
  pitter session send <세션 ID> --body-file 파일|- [--host 기기] [--retry 요청ID] [--json]
  pitter session wait <요청 ID> [--timeout 초] [--host 기기] [--json]
  pitter session read <세션 ID> [--limit 개수] [--host 기기] [--json]
  pitter session stop <세션 ID> [--host 기기] [--json]
  pitter session close <세션 ID> [--stop] [--host 기기] [--json]
  pitter task start --agent 에이전트 --title 제목 --body-file 파일|- [--worktree ID | --new 이름 [--from 워크트리ID] [--base 브랜치]]
                   [--model 모델 [--effort 강도]] [--host 기기] [--retry 요청ID] [--json]
  pitter task list [--all] [--json]
  pitter task show <작업 ID> [--json]
  pitter task wait <작업 ID> [--timeout 초] [--json]
  pitter task send <작업 ID> --body-file 파일|- [--retry 요청ID] [--json]
  pitter task drop <작업 ID> [--json]
  pitter task stop <작업 ID> [--json]
  pitter task close <작업 ID> [--json]
  pitter task retry <작업 ID> [--agent 에이전트] [--model 모델 [--effort 강도]] [--body-file 파일|-]
                   [--retry 요청ID] [--json]   (--retry는 결과를 모르는 같은 요청을 잇는다)
  pitter terminal list [--host 기기] [--worktree ID] [--json]
  pitter terminal create --worktree ID [--title 제목] [--command 명령] [--host 기기] [--retry 요청ID] [--json]
  pitter terminal read <터미널 ID> [--limit 줄수] [--screen] [--host 기기] [--json]
  pitter terminal send <터미널 ID> (--text 글 [--enter] | --enter | --interrupt) [--host 기기] [--json]
  pitter terminal close <터미널 ID> [--host 기기] [--json]
  pitter browser create --name "이름" [--ticket PIT-12] [--login example.com] [--json]
  pitter browser list [--ticket PIT-12] [--json]
  pitter browser run <공간> [--file 파일|-]
  pitter browser login <공간> example.com [--json]
  pitter browser handoff <공간> --reason "이유" [--json]
  pitter browser wait <공간> [--timeout 초] [--json]
  pitter browser finish <공간> [--keep] [--json]
  pitter computer apps [--host 기기] [--json]
  pitter computer use --app 앱 --reason "이유" [--host 기기] [--json]
  pitter computer open --app 앱 [--host 기기] [--json]
  pitter computer windows --app 앱 [--host 기기] [--json]
  pitter computer read --app 앱 [--window ID] [--find 글] [--element 번호] [--shot] [--host 기기] [--json]
  pitter computer wait --app 앱 (--text 글 | --enabled 글 | --title 글) [--window ID] [--timeout 초] [--host 기기] [--json]
  pitter computer click --app 앱 (--element 번호 | --at x,y) [--button right|middle] [--count 2|3] [--with 키]
  pitter computer action --app 앱 --element 번호 --name 이름
  pitter computer set --app 앱 --element 번호 (값은 표준 입력)
  pitter computer type --app 앱 [--element 번호] (글은 표준 입력)
  pitter computer paste --app 앱 (글은 표준 입력)
  pitter computer key --app 앱 --key CmdOrCtrl+A
  pitter computer scroll --app 앱 (--element 번호 | --at x,y) --to up|down|left|right [--pages 수]
  pitter computer drag --app 앱 (--from 번호 --to 번호 | --from-at x,y --to-at x,y)
                      click부터 drag까지는 [--window ID] [--front --reason "이유"] [--host 기기] [--json]도 받는다
  pitter video status [--json]
  pitter video schema [종류] [--json]
  pitter video check <episode.json> [--audio 폴더] [--deep] [--json]
  pitter video frame <episode.json> --at 시각 --out 파일.png [--audio 폴더] [--final] [--json]
  pitter video draft <episode.json> [--json]
  pitter video model <모델.sculta> [--out 파일.glb] [--json]
  pitter video render <episode.json> [--out 파일.mp4] [--audio 폴더] [--final] [--wait [--timeout 초]] [--json]
  pitter video split <episode.json> --take 녹음.wav [--wait [--timeout 초]] [--json]
  pitter video jobs [--json]
  pitter video show <작업 ID> [--json]
  pitter video wait <작업 ID> [--timeout 초] [--json]
  pitter video cancel <작업 ID> [--json]
  pitter scene list [--json]
  pitter scene save <폴더> [--json]
  pitter scene shot <장면> [--view x,z,방향[,높이[,각도]]] [--version 판] [--out 파일.png] [--json]
  pitter scene pull <장면> [--to 폴더] [--version 판] [--json]
  pitter design check <주소> [--size 1440x900,390x844] [--wait-for 대상] [--design 파일] [--rule 규칙,…]
                      [--against 결과.json] [--out 폴더] [--json]
  pitter design check --space <공간> --page p1 [같은 옵션]
  pitter capture screens [--json]
  pitter capture shot <screen> [--size 1440x900] [--lang ko|en] [--skin name] [--theme dark|light]
    [--steps file.json] [--out file.png|folder] [--json]
  pitter capture menu app|tray|page [--lang ko|en] [--json]
  pitter tool list [--json]
  pitter tool show <이름> [--json]
  pitter tool save <폴더> [--json]
  pitter tool pull <이름> [--to 폴더] [--force] [--json]
  pitter tool run <이름> [--timeout 초] [-- 인자…]
  pitter skills list
  pitter skills get <이름>
  pitter update (다른 기기에 설치한 명령만)
`

/** 하위 명령이 종료 코드를 정하는 세션 명령. 나머지는 조회(lookup)다. */
const MESSAGES = new Map(Object.entries({ start, send, wait, read, stop, close }))

/** 앱이 있는 컴퓨터에서만 되는 명령. */
const LOCAL = new Map(
  Object.entries({
    browser: { name: '브라우저', run: browser },
    video: { name: '영상', run: video },
    scene: { name: '3D 장면', run: scene },
    design: { name: 'UI 검사', run: design },
    capture: { name: 'capture', run: capture },
  }),
)

const One = z.object({ ticket: CliTicket })
const Many = z.object({ tickets: z.array(CliTicket) })

const line = (t: CliTicket) => `${t.key}  ${t.status}  ${flat(t.title)}  ${t.assignee ?? '미배정'}\n`

const detail = (t: CliTicket) =>
  [
    `${t.key}  ${flat(t.title)}`,
    `상태: ${t.status}`,
    `담당: ${t.assignee ?? '미배정'}`,
    ...(t.tag ? [`태그: ${flat(t.tag)}`] : []),
    ...(t.link ? [`링크: ${flat(t.link)}`] : []),
    ...(t.body ? ['', t.body] : []),
  ].join('\n') + '\n'

function status(s: string | undefined): TicketStatus | undefined {
  if (s === undefined) return undefined
  const found = TICKET_STATUSES.find((x) => x === s)
  if (!found) throw new UsageError(`모르는 상태: ${s}`)
  return found
}

export function key(s: string): string {
  const n = parseTicketKey(s)
  if (n === undefined) throw new UsageError(`티켓 키가 아니다: ${s}`)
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
      else io.out(r.tickets.map(line).join('') || '티켓이 없다.\n')
      return
    }
    case 'show': {
      const { values, positionals } = args(argv, { json }, 1)
      const r = await call(io, 'GET', `/tickets/${key(positionals[0]!)}`, One)
      return show(values.json, r.ticket, detail)
    }
    case 'create': {
      const { values } = args(argv, { title: text, 'body-file': text, json }, 0)
      if (!values.title?.trim()) throw new UsageError('--title이 필요하다.')
      const path = values['body-file']
      const input: CliTicketCreate = {
        title: values.title,
        ...(path === undefined ? {} : { body: await bodyText(path, io, '본문이 비어 있어 티켓을 만들지 않았다.') }),
      }
      return show(values.json, (await call(io, 'POST', '/tickets', One, input)).ticket, line)
    }
    case 'update': {
      const { values, positionals } = args(argv, { status: text, link: text, json }, 1)
      const to = status(values.status)
      if (to === undefined && values.link === undefined) throw new UsageError('--status나 --link가 필요하다.')
      const patch: CliTicketUpdate = {
        ...(to === undefined ? {} : { status: to }),
        ...(values.link === undefined ? {} : { link: values.link }),
      }
      const r = await call(io, 'PATCH', `/tickets/${key(positionals[0]!)}`, One, patch)
      return show(values.json, r.ticket, line)
    }
    default:
      throw new UsageError(`모르는 티켓 명령: ${command ?? '(없음)'}`)
  }
}

function skills(command: string | undefined, argv: string[], io: Io): void {
  if (command === 'list') {
    args(argv, {}, 0)
    io.out(skillNames().join('\n') + '\n')
    return
  }
  if (command !== 'get') throw new UsageError(`모르는 스킬 명령: ${command ?? '(없음)'}`)
  const name = args(argv, {}, 1).positionals[0]!
  const guide = skillGuide(name)
  if (guide === undefined) throw new UsageError(`모르는 스킬: ${name}`)
  io.out(guide)
}

/** pitter 명령. 0 성공, 1 실행 실패(design check는 오류를 찾았을 때도), 2 잘못된 사용법, 3 사용자의 답을 기다리거나 사용자가 브라우저 공간을 씀. tool run은 도구의 종료 코드를 낸다. */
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
      if (connectionFile(io)) throw new CliError(`${local.name} 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.`)
      return await local.run(command, rest, io)
    }
    if (group === 'ticket') await ticket(command, rest, io)
    else if (group === 'host') await host(command, rest, io)
    else if (group === 'worktree') await worktree(command, rest, io)
    else if (group === 'session') await session(command, rest, io)
    else if (group === 'skills') skills(command, rest, io)
    else throw new UsageError(group ? `모르는 명령: ${group}` : '명령이 필요하다.')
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
