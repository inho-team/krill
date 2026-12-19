import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ENTER, sleep, spawnDriver, waitFor, win } from './helpers.js'

/** 데몬이 죽은 뒤(go 파일이 생긴 뒤)에만 명령을 돌리고, 끝나면 done 파일을 만든다. 셸의 시작 폴더에 둔다. */
export const whileAway = (command: string) =>
  (win
    ? `while(!(Test-Path go)){Start-Sleep -Milliseconds 20}; ${command}; Set-Content done 1`
    : `while [ ! -e go ]; do sleep 0.02; done; ${command}; echo 1 > done`) + ENTER

export async function letItRun(dir: string): Promise<void> {
  writeFileSync(join(dir, 'go'), '')
  await waitFor(() => {
    if (!existsSync(join(dir, 'done'))) throw new Error('셸의 명령이 끝나지 않았다')
  }).catch(async (e: Error) => {
    throw new Error(`${e.message}. 화면: ${await lastScreen(dir).catch((x: Error) => x.message)}`)
  })
  // 마지막 출력이 셸에서 호스트까지 가는 시간
  await sleep(300)
}

/** 멈춘 셸이 시작하지 못했는지, 명령을 못 받았는지, 출력하다 멈췄는지 가른다. */
async function lastScreen(dir: string): Promise<string> {
  const d = await spawnDriver(dir)
  try {
    const [s] = await d.list()
    return s ? JSON.stringify({ alive: s.alive, text: (await d.text(s.id)).slice(-500) }) : '세션이 없다'
  } finally {
    await d.kill()
  }
}

/** n1. 부터 n<count>. 까지 빠르게 출력한다. */
export const flood = (count: number) =>
  win ? `[Console]::Out.Write((1..${count} | % { "n$_.\`r\`n" }) -join '')` : `seq -f 'n%.0f.' 1 ${count}`

/** 10ms마다 번호를 하나씩 출력한다. 끝나지 않는다. */
export const counter =
  (win
    ? 'for($i=1;;$i++){"n$i.";Start-Sleep -Milliseconds 10}'
    : 'i=0; while :; do i=$((i+1)); echo "n$i."; sleep 0.01; done') + ENTER

export const numbers = (text: string) => [...text.matchAll(/^n(\d+)\.$/gm)].map((m) => Number(m[1]))
export const count = (text: string, part: string) => text.split(part).length - 1
