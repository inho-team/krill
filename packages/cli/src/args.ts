import { readFileSync } from 'node:fs'
import { parseArgs, type ParseArgsConfig } from 'node:util'
import * as z from 'zod'
import { CliError } from './client.js'
import type { Io } from './run.js'

export { flat, noControl } from '@pitter/protocol'

/** Incorrect use (exit code 2). */
export class UsageError extends Error {}
/** --help was given (exit code 0). */
export class HelpAsked extends Error {}

/** Reads options and positional arguments. It is a usage error unless the number of positional arguments is between count and max. */
export function args<T extends NonNullable<ParseArgsConfig['options']>>(
  argv: string[],
  options: T,
  count: number,
  max = count,
) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: { ...options, help: { type: 'boolean', short: 'h' } as const },
      allowPositionals: true,
      strict: true,
    })
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
  if ((parsed.values as { help?: boolean }).help) throw new HelpAsked()
  const given = parsed.positionals.length
  if (given < count || given > max) throw new UsageError('Wrong number of arguments.')
  return parsed
}

/** Keeps a condition given as an empty shell variable from being read as 'all'. */
export function filled(name: string, value: string | undefined): string | undefined {
  if (value !== undefined && !value.trim()) throw new UsageError(`--${name} is empty.`)
  return value
}

export function required(name: string, value: string | undefined): string {
  const v = filled(name, value)
  if (v === undefined) throw new UsageError(`--${name} is required.`)
  return v
}

export function integer(name: string, value: string | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback
  const n = /^\d+$/.test(value) ? Number(value) : 0
  if (n < 1 || n > max) throw new UsageError(`--${name} must be an integer from 1 to ${max}.`)
  return n
}

export function requestId(s: string): string {
  if (!z.uuid().safeParse(s).success) throw new UsageError(`Not a request ID: ${s}`)
  return s
}

export const json = { type: 'boolean' } as const
export const text = { type: 'string' } as const

/** Reads the body from a file or standard input (-). A missing body does not pass as success. */
export async function bodyText(path: string, io: Io, empty: string): Promise<string> {
  let body: string
  try {
    body = path === '-' ? await io.stdin() : readFileSync(path, 'utf8')
  } catch (e) {
    throw new CliError(`Cannot read the body file: ${path} (${(e as NodeJS.ErrnoException).code})`)
  }
  if (!body.trim()) throw new CliError(empty)
  return body
}
