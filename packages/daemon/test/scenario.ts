import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ENTER, sleep, spawnDriver, waitFor, win } from './helpers.js'

/** Runs the commands only after the daemon has died (after the go file appears) and creates a done file at the end. Placed in the shell's starting folder. */
export const whileAway = (command: string) =>
  (win
    ? `while(!(Test-Path go)){Start-Sleep -Milliseconds 20}; ${command}; Set-Content done 1`
    : `while [ ! -e go ]; do sleep 0.02; done; ${command}; echo 1 > done`) + ENTER

export async function letItRun(dir: string): Promise<void> {
  writeFileSync(join(dir, 'go'), '')
  await waitFor(() => {
    if (!existsSync(join(dir, 'done'))) throw new Error('The shell command did not finish')
  }).catch(async (e: Error) => {
    throw new Error(`${e.message}. Screen: ${await lastScreen(dir).catch((x: Error) => x.message)}`)
  })
  // Time for the last output to get from the shell to the host
  await sleep(300)
}

/** Tells whether a stuck shell failed to start, did not receive the command, or stopped while printing. */
async function lastScreen(dir: string): Promise<string> {
  const d = await spawnDriver(dir)
  try {
    const [s] = await d.list()
    return s ? JSON.stringify({ alive: s.alive, text: (await d.text(s.id)).slice(-500) }) : 'No such session'
  } finally {
    await d.kill()
  }
}

/** Prints n1. through n<count>. quickly. */
export const flood = (count: number) =>
  win ? `[Console]::Out.Write((1..${count} | % { "n$_.\`r\`n" }) -join '')` : `seq -f 'n%.0f.' 1 ${count}`

/** Prints one number every 10 ms. Never ends. */
export const counter =
  (win
    ? 'for($i=1;;$i++){"n$i.";Start-Sleep -Milliseconds 10}'
    : 'i=0; while :; do i=$((i+1)); echo "n$i."; sleep 0.01; done') + ENTER

export const numbers = (text: string) => [...text.matchAll(/^n(\d+)\.$/gm)].map((m) => Number(m[1]))
export const count = (text: string, part: string) => text.split(part).length - 1
