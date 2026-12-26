import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  checkToolFiles,
  CliTool,
  CliToolSaved,
  CliToolSource,
  TOOL_MAX_BYTES,
  TOOL_MAX_FILES,
  toolCanonical,
  ToolName,
  ToolRef,
  ToolRefused,
  type ToolFiles,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, integer, json, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import { fields, print, query, row } from './lookup.js'
import type { Io } from './run.js'

const One = z.object({ tool: CliTool })
const Many = z.object({ tools: z.array(CliTool) })

const STATE: Record<CliTool['state'], string> = {
  approved: 'approved',
  pending: 'waiting for approval',
  rejected: 'refused',
  off: 'off',
}
const TIMEOUT_DEFAULT_S = 600
const TIMEOUT_MAX_S = 86_400
const SAVE_MS = 30_000

/** Starts a tool program. Tests replace it with a fake. */
export type Exec = (
  program: string,
  argv: string[],
  o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
) => Promise<{ code: number; timedOut: boolean; missing: boolean }>

const realExec: Exec = (program, argv, o) =>
  new Promise((done) => {
    // Does not go through a shell. Input and output are connected directly to the caller.
    const child = spawn(program, argv, { cwd: o.cwd, env: o.env, stdio: 'inherit', shell: false })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, o.timeoutMs)
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      done({ code: 1, timedOut, missing: e.code === 'ENOENT' })
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      done({ code: code ?? 1, timedOut, missing: false })
    })
  })

/** The calling session. The server finds the bot by this session. */
function me(io: Io): string {
  const id = io.env.ORCA_AGENT_SESSION_ID
  if (!id)
    throw new CliError(
      'Tool commands work only inside a bot session that Pitter opened. The session is unknown in this shell.',
    )
  return id
}

function toolName(s: string): string {
  if (!ToolName.safeParse(s).success) throw new UsageError(`Not a tool name: ${s}`)
  return s
}

/** An assigned tool can also be named as `name@ID`. */
function toolRef(s: string): string {
  if (!ToolRef.safeParse(s).success) throw new UsageError(`Not a tool name: ${s}`)
  return encodeURIComponent(s)
}

const hashOf = (files: ToolFiles) => createHash('sha256').update(toolCanonical(files)).digest('hex')

/** Reads the text files in the folder. Links and files that are not text are not uploaded. */
function readFolder(root: string): ToolFiles {
  const files: ToolFiles = {}
  let total = 0
  const walk = (dir: string, prefix: string) => {
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch (e) {
      throw new CliError(`Cannot read the tool folder: ${dir} (${(e as NodeJS.ErrnoException).code})`)
    }
    for (const name of names) {
      const path = join(dir, name)
      const rel = prefix + name
      const stat = lstatSync(path)
      if (stat.isSymbolicLink()) throw new CliError(`Links cannot be uploaded: ${rel}`)
      if (stat.isDirectory()) {
        walk(path, `${rel}/`)
        continue
      }
      if (!stat.isFile()) throw new CliError(`Not a file: ${rel}`)
      total += stat.size
      if (Object.keys(files).length >= TOOL_MAX_FILES)
        throw new CliError(`More than ${TOOL_MAX_FILES} files. Keep only the files the tool needs in the folder.`)
      if (total > TOOL_MAX_BYTES) throw new CliError(`The files add up to more than ${TOOL_MAX_BYTES / 1024}KB.`)
      try {
        files[rel] = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
      } catch {
        throw new CliError(`Not a UTF-8 text file: ${rel}`)
      }
    }
  }
  walk(root, '')
  return files
}

/** All files in the folder (relative paths). An empty list if it does not exist. */
function listed(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, prefix: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.isSymbolicLink()) walk(join(dir, e.name), `${prefix}${e.name}/`)
      else out.push(prefix + e.name)
    }
  }
  try {
    walk(root, '')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  return out.sort()
}

function writeFiles(root: string, files: ToolFiles): void {
  for (const [rel, body] of Object.entries(files)) {
    const path = join(root, ...rel.split('/'))
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, body, { mode: 0o600 })
  }
}

/** Places the approved version on the device. If what is there differs by even one character, deletes it and writes it again. */
function place(io: Io, source: CliToolSource): string {
  const root = io.env.PITTER_TOOL_CACHE || join(io.home, '.pitter', 'tools')
  const dir = join(root, source.hash)
  const paths = Object.keys(source.files).sort()
  const have = listed(dir)
  const same =
    have.length === paths.length &&
    have.every((p, i) => p === paths[i]) &&
    paths.every((p) => {
      const path = join(dir, ...p.split('/'))
      return lstatSync(path).isFile() && readFileSync(path, 'utf8') === source.files[p]
    })
  if (same) return dir
  try {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFiles(dir, source.files)
  } catch (e) {
    throw new CliError(
      `Cannot place the tool files (${(e as NodeJS.ErrnoException).code ?? 'unknown error'}): ${dir}. Inside a sandbox, run it again with escalated permissions.`,
    )
  }
  return dir
}

const line = (t: CliTool) =>
  row([
    t.ref,
    STATE[t.state],
    t.approved === null ? null : `version ${t.approved}`,
    t.owner === null ? 'my tool' : `tool of ${t.owner || '(no owner)'}`,
    t.description,
  ])

const detail = (t: CliTool) =>
  fields([
    ['Name', t.ref],
    ['Made by', t.owner === null ? 'me' : t.owner || '(no owner)'],
    ['State', STATE[t.state]],
    ['Version that runs', t.approved === null ? null : String(t.approved)],
    ['Version waiting', t.pending === null ? null : String(t.pending)],
    ['Description', t.description],
    ['Usage', t.usage],
    ...(t.reason === null ? [] : [['Reason for refusal', t.reason || '(not given)'] as [string, string]]),
  ])

export async function tool(
  command: string | undefined,
  argv: string[],
  io: Io,
  exec: Exec = realExec,
): Promise<number> {
  switch (command) {
    case 'list': {
      const { values } = args(argv, { json }, 0)
      const r = await call(io, 'GET', `/tools${query({ me: me(io) })}`, Many)
      print(io, values.json, r, () => r.tools.map(line).join('') || 'No tools to use.\n')
      return 0
    }
    case 'show': {
      const { values, positionals } = args(argv, { json }, 1)
      const r = await call(io, 'GET', `/tools/${toolRef(positionals[0]!)}${query({ me: me(io) })}`, One)
      print(io, values.json, r, () => detail(r.tool))
      return 0
    }
    case 'save': {
      const { values, positionals } = args(argv, { json }, 1)
      const session = me(io)
      const files = readFolder(resolve(io.cwd, positionals[0]!))
      try {
        checkToolFiles(files)
      } catch (e) {
        if (e instanceof ToolRefused) throw new CliError(e.message)
        throw e
      }
      const r = await call(io, 'POST', '/tools', CliToolSaved, { me: session, files }, SAVE_MS)
      print(io, values.json, r, () =>
        r.same
          ? `Nothing changed: ${r.tool.name} version ${r.n} (${STATE[r.tool.state]}).\n`
          : r.tool.approved === null
            ? `Uploaded: ${r.tool.name} version ${r.n}. It can be used once the user approves it in Pitter.\n`
            : `Uploaded: ${r.tool.name} version ${r.n} (waiting for approval). Version ${r.tool.approved} runs until it is approved.\n`,
      )
      return 0
    }
    case 'pull': {
      const { values, positionals } = args(argv, { to: text, force: { type: 'boolean' }, json }, 1)
      const name = toolName(positionals[0]!)
      const target = resolve(io.cwd, values.to ?? name)
      if (!values.force && listed(target).length)
        throw new CliError(`The folder is not empty: ${target}. Add --force to overwrite.`)
      const r = await call(io, 'GET', `/tools/${name}/source${query({ me: me(io) })}`, CliToolSource)
      if (hashOf(r.files) !== r.hash)
        throw new CliError('The received files do not match the hash from the server. Nothing was written.')
      try {
        // Text with other paths was filtered out by the path rules in protocol. It cannot point outside the folder.
        checkToolFiles(r.files)
        writeFiles(target, r.files)
      } catch (e) {
        throw new CliError(
          e instanceof ToolRefused ? e.message : `Cannot write (${(e as NodeJS.ErrnoException).code}): ${target}`,
        )
      }
      print(io, values.json, { name: r.name, n: r.n, to: target, files: Object.keys(r.files).sort() }, () =>
        fields([
          ['Received', `${r.name} version ${r.n}`],
          ['Folder', target],
        ]),
      )
      return 0
    }
    case 'run': {
      const cut = argv.indexOf('--')
      const { values, positionals } = args(cut < 0 ? argv : argv.slice(0, cut), { timeout: text }, 1)
      const rest = cut < 0 ? [] : argv.slice(cut + 1)
      const name = positionals[0]!
      const ref = toolRef(name)
      const timeoutS = integer('timeout', values.timeout, TIMEOUT_DEFAULT_S, TIMEOUT_MAX_S)
      const r = await call(io, 'GET', `/tools/${ref}/run${query({ me: me(io) })}`, CliToolSource)
      // Runs only after checking that it matches what the user approved.
      if (hashOf(r.files) !== r.hash)
        throw new CliError('The received files do not match the approved hash. The tool was not run.')
      try {
        checkToolFiles(r.files)
      } catch (e) {
        throw new CliError(e instanceof ToolRefused ? e.message : String(e))
      }
      const dir = place(io, r)
      const [program, ...fixed] = r.run
      if (!program || isAbsolute(program)) throw new CliError("The tool's run is not valid.")
      // Arguments that point to files in the folder become absolute paths of where they were placed.
      const own = fixed.map((a) => (Object.hasOwn(r.files, a) ? join(dir, ...a.split('/')) : a))
      const done = await exec(program, [...own, ...rest], {
        cwd: io.cwd,
        env: { ...io.env, PITTER_TOOL_DIR: dir, PITTER_TOOL_NAME: r.name },
        timeoutMs: timeoutS * 1000,
      })
      if (done.missing) throw new CliError(`${name}: this device does not have the program ${program}.`)
      if (done.timedOut)
        throw new CliError(
          `${name}: stopped because it did not finish within ${timeoutS} seconds. Use --timeout to allow more time.`,
        )
      return done.code
    }
    default:
      throw new UsageError(`Unknown tool command: ${command ?? '(none)'}`)
  }
}
