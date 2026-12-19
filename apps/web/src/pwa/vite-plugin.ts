import type { Plugin } from 'vite'
import { cacheVersion, swSource } from './sw-source.js'

const FONT = /\.(woff2?|ttf|otf)$/

/** 빌드한 앱 껍데기(글꼴 제외)를 미리 받는 sw.js를 dist에 만든다. 글꼴은 쓸 때 캐시한다. */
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
