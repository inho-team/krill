// 내 탭의 페이지에 붙는 프리로드. Electron은 최상위 프레임의 prompt()를 오류로 바꿔 놓는다.
// 그 하나만 되돌리고, 다른 기능은 페이지에 넘기지 않는다.
import { contextBridge, ipcRenderer } from 'electron'
import { BROWSER_PROMPT } from './commands.js'

contextBridge.executeInMainWorld({
  func: (ask: (text: string, value: string) => string | null) => {
    window.prompt = function prompt(text?: string, value?: string) {
      return ask(text === undefined ? '' : String(text), value === undefined ? '' : String(value))
    }
  },
  args: [
    // 답할 때까지 페이지가 멈춘다. 원래 prompt()와 같다.
    (text: string, value: string) => {
      const answer: unknown = ipcRenderer.sendSync(BROWSER_PROMPT, String(text), String(value))
      return typeof answer === 'string' ? answer : null
    },
  ],
})
