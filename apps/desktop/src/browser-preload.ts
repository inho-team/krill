// Preload attached to pages of my tabs. Electron replaces the top frame's prompt() with an error.
// Restores only that and passes no other feature to the page. Swiping and login field watching run where they do not mix with the page.
import { contextBridge, ipcRenderer } from 'electron'
import { BROWSER_PROMPT } from './commands.js'
import { watchPasswords } from './passwords/page.js'
import { drawSwipeArrow } from './swipe/arrow.js'
import { watchSwipeWheel } from './swipe/wheel.js'

if (process.platform === 'darwin' && process.isMainFrame) {
  watchSwipeWheel(ipcRenderer)
  drawSwipeArrow(ipcRenderer)
}

if (process.isMainFrame) watchPasswords(ipcRenderer)

// Electron leaves prompt() in inner frames as is.
if (process.isMainFrame)
  contextBridge.executeInMainWorld({
    func: (ask: (text: string, value: string) => string | null) => {
      window.prompt = function prompt(text?: string, value?: string) {
        return ask(text === undefined ? '' : String(text), value === undefined ? '' : String(value))
      }
    },
    args: [
      // The page stops until answered, the same as the original prompt().
      (text: string, value: string) => {
        const answer: unknown = ipcRenderer.sendSync(BROWSER_PROMPT, String(text), String(value))
        return typeof answer === 'string' ? answer : null
      },
    ],
  })
