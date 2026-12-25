// 장면 폴더의 그림과 모형을 꺼낸다. 네트워크는 쓰지 않는다.
import type { Texture } from 'three'
import { SRGBColorSpace, TextureLoader } from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'

const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  glb: 'model/gltf-binary',
}

export class SceneFiles {
  private readonly urls = new Map<string, string>()

  constructor(private readonly files: Record<string, string>) {}

  bytes(path: string): Uint8Array<ArrayBuffer> {
    const data = this.files[path]
    if (data === undefined) throw new Error(`장면 폴더에 없는 파일이다: ${path}`)
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  }

  /** 파일을 가리키는 주소. `<img>`나 CSS에 쓴다. */
  url(path: string): string {
    const had = this.urls.get(path)
    if (had) return had
    const type = TYPES[path.split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream'
    const url = URL.createObjectURL(new Blob([this.bytes(path)], { type }))
    this.urls.set(path, url)
    return url
  }

  async texture(path: string): Promise<Texture> {
    const t = await new TextureLoader().loadAsync(this.url(path))
    t.colorSpace = SRGBColorSpace
    return t
  }

  model(path: string): Promise<GLTF> {
    return new GLTFLoader().parseAsync(this.bytes(path).buffer, '')
  }
}
