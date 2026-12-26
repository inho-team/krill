import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { koreanText, koreanVideoText, KOREAN_VIDEO_TEXT } from '../src/index.js'

const slots = (s: string) => [...s.matchAll(/\{(\d+)\*?\}/g)].map((m) => m[1]!)
const fill = (s: string) => s.replace(/\{(\d+)\*?\}/g, (_, n: string) => `Zq${n}`)

describe('Korean for the video engine', () => {
  it('uses only arguments that the English has', () => {
    for (const [english, ko] of KOREAN_VIDEO_TEXT) {
      expect(ko, english).toMatch(/[가-힣]/)
      expect(english).not.toMatch(/[가-힣]/)
      expect(slots(english), english).toEqual(slots(english).map((_, i) => String(i)))
      for (const n of slots(ko)) expect(slots(english), english).toContain(n)
    }
  })

  it('finds each message by itself, with its arguments kept', () => {
    const wrong = KOREAN_VIDEO_TEXT.filter(
      ([e]) => e === e.trim() && (e.includes('{0') || e.split(' ').length > 2 || /[.?!]$/.test(e)),
    )
      .map(([e, ko]) => ({ en: e, said: koreanVideoText(fill(e)), ko: fill(ko) }))
      .filter((x) => x.said !== x.ko)
    expect(wrong).toEqual([])
  })

  it('has no Korean for a message that the engine no longer says', () => {
    const root = fileURLToPath(new URL('../../video-engine/crates', import.meta.url))
    const code = globSync('**/*.rs', { cwd: root })
      .map((f) => readFileSync(`${root}/${f}`, 'utf8'))
      .join('\n')
      .replace(/\\\r?\n\s*/g, '')
      .replace(/\\(["\\])/g, '$1')
      .replace(/\{\{/g, '{')
      .replace(/\}\}/g, '}')
    const gone = KOREAN_VIDEO_TEXT.filter(([e]) => e.split(/\{\d+\*?\}/).some((part) => !code.includes(part.trim())))
    expect(gone.map(([e]) => e)).toEqual([])
  })

  it('translates each problem in the output, after the place it is in', () => {
    const said = [
      'note: narration is loud',
      'scenes[3]: dur must be greater than 0',
      'error: scene error: board scene [n01, n02]: lines is empty',
      '  some output of ffmpeg',
    ]
    const [note, scene, error, other] = koreanVideoText(said.join('\n')).split('\n')
    expect(note).toBe('참고: narration is loud')
    expect(scene).toMatch(/^scenes\[3\]: dur는 0보다 커야/)
    expect(error).toBe('오류: 장면 오류: board 장면 [n01, n02]: lines가 비어 있습니다')
    expect(other).toBe('  some output of ffmpeg')
  })

  it('translates a failed render in a workflow, and leaves other programs alone', () => {
    expect(koreanText('Render(n-2): error: unsupported encoder: x265')).toBe(
      'Render(n-2): 오류: 지원하지 않는 인코더입니다. x265',
    )
    for (const text of [
      'error: failed to push some refs',
      'I/O error: disk is full',
      'Deploy(a): exit code 1',
      'git failed: remote rejected',
      'number',
      'my own words\nerror: unsupported encoder: x265\nmore words',
    ])
      expect(koreanText(text)).toBe(text)
  })

  it('knows a problem after the number of a part', () => {
    expect(koreanVideoText('scene 1(model3d): parts[2] file must be a .glb file')).toBe(
      '장면 1(model3d): parts[2] file에는 .glb 파일을 지정하세요',
    )
  })
})
