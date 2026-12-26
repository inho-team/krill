import { ImageAddon } from '@xterm/addon-image'
import type { Terminal, IDisposable } from '@xterm/xterm'
import type { PitterSettings } from '@pitter/protocol'
import { resolveTerminalLigaturesEnabled } from './orca/terminal-ligatures.js'

let accelerated: boolean | undefined
function supportsAcceleration() {
  if (accelerated !== undefined) return accelerated
  if (typeof WebGL2RenderingContext === 'undefined') return false
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })
  if (!gl) return false
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
  accelerated = !/swiftshader|llvmpipe|software|virtual/i.test(renderer)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return accelerated
}

// Draws only code operators as ligatures of the same font, without the permission to list local fonts.
function joinOperators(text: string): [number, number][] {
  return Array.from(text.matchAll(/===?|!==?|=>|->|<-|<=|>=|&&|\|\||::|\.\.\.?|\?\?|\?\.|\+\+|--|<<|>>/g), (m) => [
    m.index,
    m.index + m[0].length,
  ])
}

export function createRendering(term: Terminal, el: HTMLElement, answered: () => boolean, initialImages: boolean) {
  let images: IDisposable[] = []
  let joiner: number | undefined
  let webgl: IDisposable | undefined
  let requested: PitterSettings['terminalGpuAcceleration'] | undefined
  let revision = 0
  function setImages(enabled: boolean) {
    if (enabled === Boolean(images.length)) return
    if (enabled) {
      const limit = 8 * 1024 * 1024
      const addon = new ImageAddon({
        enableSizeReports: false,
        showPlaceholder: false,
        storageLimit: 32,
        pixelLimit: 8000000,
        sixelSizeLimit: limit,
        iipSizeLimit: limit,
      })
      term.loadAddon(addon)
      // The newer parser is called first, so it intercepts queries already answered by the daemon again.
      images = [
        term.parser.registerCsiHandler({ final: 'c' }, answered),
        term.parser.registerCsiHandler({ prefix: '?', final: 'S' }, answered),
        addon,
      ]
    } else {
      for (const handle of images) handle.dispose()
      images = []
    }
  }
  setImages(initialImages)
  function restoreDom() {
    webgl?.dispose()
    webgl = undefined
    el.dataset.renderer = 'dom'
  }
  async function changeRenderer(mode: PitterSettings['terminalGpuAcceleration']) {
    if (mode === requested) return
    requested = mode
    const id = ++revision
    restoreDom()
    try {
      if (mode === 'off' || (mode === 'auto' && !supportsAcceleration())) return
      const { WebglAddon } = await import('@xterm/addon-webgl')
      if (id !== revision) return
      const addon = new WebglAddon()
      webgl = addon
      addon.onContextLoss(() => {
        if (id === revision) restoreDom()
      })
      term.loadAddon(addon)
      el.dataset.renderer = 'webgl'
    } catch {
      if (id === revision) restoreDom()
    }
  }
  return {
    update(
      ligatures: PitterSettings['terminalLigatures'],
      font: string,
      gpu: PitterSettings['terminalGpuAcceleration'],
      title: string,
      inline: boolean,
    ) {
      setImages(inline)
      const enabled = resolveTerminalLigaturesEnabled(ligatures, font)
      if (enabled && joiner === undefined) joiner = term.registerCharacterJoiner(joinOperators)
      if (!enabled && joiner !== undefined) {
        term.deregisterCharacterJoiner(joiner)
        joiner = undefined
      }
      if (term.element) term.element.style.fontVariantLigatures = enabled ? 'normal' : 'none'
      void changeRenderer(gpu === 'auto' && /\bgemini\b/i.test(title) ? 'off' : gpu)
    },
    dispose() {
      revision++
      setImages(false)
      restoreDom()
      if (joiner !== undefined) term.deregisterCharacterJoiner(joiner)
    },
  }
}
