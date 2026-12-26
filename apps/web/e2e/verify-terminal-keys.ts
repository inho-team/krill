import { expect, type Page } from '@playwright/test'

export async function verifyTerminalKeys(page: Page, run: (page: Page, cmd: string) => Promise<void>) {
  const screenText = (page: Page) => page.locator('.xterm-rows').last()
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'))
  // Reads input as raw bytes without running it as a command. The shell state is restored after a time limit even if the test fails.
  const probe = String.raw`import os, tty, termios, select
saved = termios.tcgetattr(0)
try:
    tty.setraw(0)
    for i,mode in enumerate(["", "\x1b[>4;2m", "\x1b[>1u", "\x1b[<u\x1b[>4;0m", "", ""]):
        print(mode+"\r\nkey-ready-"+str(i),flush=True)
        data=b""
        while not data.endswith(b"!"):
            if not select.select([0],[],[],12)[0]: raise TimeoutError()
            data+=os.read(0,128)
        print("\r\nkey-"+str(i)+"="+data.hex(),flush=True)
finally:
    print(("\x1b[<u" if i == 2 else "")+"\x1b[>4;0m",flush=True)
    termios.tcsetattr(0,termios.TCSANOW,saved)`
  await run(page, `python3 -c 'import base64;exec(base64.b64decode("${Buffer.from(probe).toString('base64')}"))'`)
  const verify = async (i: number, keys: string[], bytes: string) => {
    await expect(screenText(page)).toContainText('key-ready-' + i, { timeout: 12000 })
    for (const key of keys) await page.keyboard.press(key)
    await page.keyboard.insertText('!')
    await expect(screenText(page)).toContainText('key-' + i + '=' + Buffer.from(bytes + '!').toString('hex'))
  }
  await verify(
    0,
    [
      'Shift+Enter',
      'Alt+ArrowLeft',
      'Alt+ArrowRight',
      'Control+Backspace',
      ...(mac ? ['Meta+ArrowLeft', 'Meta+ArrowRight', 'Meta+Backspace', 'Meta+Delete'] : []),
    ],
    '\x1b\r\x1bb\x1bf\x17' + (mac ? '\x01\x05\x15\x0b' : ''),
  )
  await verify(1, ['Shift+Enter', 'Alt+Enter'], '\x1b[27;2;13~\x1b[27;3;13~')
  await verify(2, ['Shift+Enter', 'Control+Enter', 'Alt+ArrowLeft'], '\x1b[13;2u\x1b[13;5u\x1b[1;3D')
  await verify(3, ['Shift+Enter', 'Alt+ArrowRight'], '\x1b\r\x1bf')
  // Reproduces a following key arriving before xterm updates the composition position on its timer.
  for (const [i, shift] of [
    [4, false],
    [5, true],
  ] as const) {
    await expect(screenText(page)).toContainText('key-ready-' + i)
    await page
      .locator('.xterm textarea')
      .last()
      .evaluate((el, shiftKey) => {
        const box = el as HTMLTextAreaElement
        box.value = ''
        box.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        box.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: '한글' }))
        box.value = '한글'
        box.setSelectionRange(2, 2)
        box.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '한글' }))
        for (const type of ['keydown', 'keyup'])
          box.dispatchEvent(
            new KeyboardEvent(type, {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              shiftKey,
              bubbles: true,
              cancelable: true,
            }),
          )
      }, shift)
    await verify(i, [], shift ? '한글\x1b\r' : '한글\r')
  }
}
