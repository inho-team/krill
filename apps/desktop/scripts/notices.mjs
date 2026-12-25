// 묶음에 든 패키지의 라이선스를 한 파일로 모은다. 라이선스를 모르는 패키지가 있으면 빌드를 멈춘다.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** metafile은 esbuild가 준 것이고, 그 안의 경로는 지금 폴더가 기준이다. */
export function notices(...metafiles) {
  const packages = new Map()
  for (const input of metafiles.flatMap((m) => Object.keys(m.inputs))) {
    if (!input.includes('node_modules/')) continue
    let dir = dirname(resolve(input))
    // 폴더 안에 형식만 적은 package.json이 있을 수 있어 이름이 있는 것을 찾는다.
    while (!name(dir)) dir = dirname(dir)
    packages.set(dir, name(dir))
  }
  const parts = [...packages].map(([dir, { name, version, license }]) => {
    const files = readdirSync(dir).filter((f) => /^(licen[sc]e|notice|third_party_notices)/i.test(f))
    if (!license && !files.length) throw new Error(`라이선스를 모르는 패키지: ${name}`)
    const texts = files.sort().map((f) => readFileSync(join(dir, f), 'utf8').trim())
    return `# ${name} ${version} (${license ?? '아래 글'})\n\n${texts.join('\n\n')}`
  })
  return `${parts.sort().join('\n\n---\n\n')}\n`
}

function name(dir) {
  const file = join(dir, 'package.json')
  const found = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  return found?.name && found.version ? found : undefined
}
