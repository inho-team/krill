// 앱 이름이 krill일 때의 데이터 폴더를 새 폴더로 한 번 복사한다. 원본은 지우지 않는다.
import { execFileSync } from 'node:child_process'
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * 복사하지 않는 것: 켜진 앱의 잠금과 접속 정보, 다시 만드는 캐시, 옛 폴더에서 계속 도는 데몬.
 * cloudflared.pid는 복사한다. 남은 터널이 있으면 새 앱이 치운다.
 */
const SKIP =
  /^(Singleton.*|lockfile|DevToolsActivePort|cli\.json|daemon|daemon-data|cli|Cache|Code Cache|GPUCache|GPUPersistentCache|Dawn.*|Graphite.*|ShaderCache|GrShaderCache)$/

/** 켜진 앱이 남긴 잠금(macOS). 링크가 `<기기>-<pid>`를 가리킨다. */
function running(dir: string): boolean {
  let pid: number
  try {
    pid = Number(/-(\d+)$/.exec(readlinkSync(join(dir, 'SingletonLock')))?.[1])
  } catch {
    return false
  }
  if (!pid) return false
  try {
    // 비정상 종료로 남은 잠금의 pid를 다른 프로그램이 쓰고 있을 수 있어 이름까지 본다.
    return /pitter|krill/i.test(execFileSync('/bin/ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' }))
  } catch {
    return false
  }
}

/** 새 폴더를 이미 쓰고 있는지. Electron이 먼저 만든 빈 폴더와 구분한다. */
const used = (dir: string) =>
  ['pitter.db', 'krill.db', 'remote.json', 'window-state.json'].some((f) => existsSync(join(dir, f)))

/**
 * 'copied' 복사했다, 'none' 할 일이 없다, 'running' 옛 앱이 켜져 있어 복사할 수 없다.
 * 옆에 다 복사한 뒤 이름을 바꾸므로 도중에 꺼져도 반만 복사한 폴더를 쓰지 않는다.
 */
export function copyOldData(from: string, to: string): 'copied' | 'none' | 'running' {
  if (used(to) || !used(from)) return 'none'
  if (running(from)) return 'running'
  const next = join(dirname(to), `${basename(to)}.next`)
  rmSync(next, { recursive: true, force: true })
  mkdirSync(next, { mode: 0o700 })
  for (const name of readdirSync(from))
    if (!SKIP.test(name))
      // 같은 디스크면 내용을 나눠 쓴다(APFS). 큰 다운로드 폴더도 바로 끝난다.
      cpSync(join(from, name), join(next, name), {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
        preserveTimestamps: true,
        verbatimSymlinks: true,
      })
  // Electron이 먼저 만든 폴더에는 다시 만들어지는 것만 있다. 그래도 지우지 않고 옆으로 치운다.
  if (existsSync(to)) {
    if (readdirSync(to).length) renameSync(to, `${to}.empty-${Date.now()}`)
    else rmdirSync(to)
  }
  renameSync(next, to)
  return 'copied'
}
