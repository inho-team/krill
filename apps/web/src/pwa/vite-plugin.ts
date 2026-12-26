import type { Plugin } from 'vite'
import { cacheVersion, swSource } from './sw-source.js'

const FONT = /\.(woff2?|ttf|otf)$/

/** Creates sw.js in dist, which precaches the built app shell (without fonts). Fonts are cached when used. */
export function pwaPlugin(): Plugin {
  return {
    name: 'krill-pwa',
    apply: 'build',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/') && !FONT.test(f))
        .map((f) => `/${f}`)
      const precache = ['/', '/index.html', ...assets]
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(cacheVersion(precache), precache) })
    },
  }
}
