// 이전 이름의 키체인 항목으로 표준 입력의 파일 하나를 열어 표준 출력에 쓰고 끝난다(old-key.ts가 띄운다).
import { app, safeStorage } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isOldName, macOldKeys, NOT_THIS_KEY } from './old-key.js'

export async function openOld(name: string): Promise<void> {
  if (!isOldName(name, process.execPath)) return app.exit(1)
  // 쓰고 있는 앱의 데이터 폴더를 함께 열지 않는다.
  const dir = mkdtempSync(join(tmpdir(), 'pitter-old-key-'))
  app.setName(name)
  app.setPath('userData', dir)
  app.dock?.hide()
  void app.whenReady().then(async () => {
    let code = 1
    try {
      const chunks: Buffer[] = []
      for await (const c of process.stdin) chunks.push(c as Buffer)
      // 없는 항목을 열면 Electron이 새로 만든다. 지운 항목을 되살리지 않는다.
      if ((await macOldKeys([name], process.execPath).left()).length) {
        // 키를 열지 못한 것과 내용이 안 맞는 것을 구분한다.
        await safeStorage.encryptStringAsync('x')
        code = NOT_THIS_KEY
        const { result } = await safeStorage.decryptStringAsync(Buffer.concat(chunks))
        await new Promise<void>((ok, fail) => process.stdout.write(result, (e) => (e ? fail(e) : ok())))
        code = 0
      }
    } catch {
      // 부른 쪽이 종료 코드로 안다. 내용은 남기지 않는다.
    }
    rmSync(dir, { recursive: true, force: true })
    app.exit(code)
  })
}
