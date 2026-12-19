import { join } from 'node:path'
import * as z from 'zod'
import { read, save } from '../clients.js'
import type { ScreenPermission } from './hub.js'

const Setting = z.object({ enabled: z.boolean() })
const Permission = z.object({ screen: z.boolean(), input: z.boolean() })

/**
 * 화면 모듈의 켜짐 상태와 마지막으로 확인한 권한.
 * `screen` 명령은 따로 뜬 프로세스라서, 켜져 있는 데몬과 파일로 주고받는다.
 */
export class ScreenSetting {
  private readonly file: string
  private readonly statusFile: string
  private broken = false

  constructor(
    dir: string,
    private readonly log: (line: string) => void = console.error,
  ) {
    this.file = join(dir, 'screen.json')
    this.statusFile = join(dir, 'screen-status.json')
  }

  /** 다른 프로세스가 바꿨을 수 있어 늘 파일을 본다. 읽지 못하면 꺼짐이다. */
  get(): boolean {
    try {
      const on = read(this.file, Setting)?.enabled ?? false
      this.broken = false
      return on
    } catch {
      // 1초마다 확인하므로 한 번만 남긴다.
      if (!this.broken) this.log('screen.json을 읽지 못해 화면을 꺼 둔다')
      this.broken = true
      return false
    }
  }

  set(on: boolean): void {
    save(this.file, { enabled: on })
  }

  /** 화면 앱이 마지막으로 알린 권한. 확인한 적이 없거나 읽지 못하면 없다. */
  permission(): ScreenPermission | undefined {
    try {
      return read(this.statusFile, Permission)
    } catch {
      return undefined
    }
  }

  setPermission(permission: ScreenPermission): void {
    save(this.statusFile, permission)
  }
}
