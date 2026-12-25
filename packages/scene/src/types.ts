export type P2 = [number, number]

export type Building = {
  type: string
  ring: P2[]
  holes: P2[][]
  h: number
  /** 지도에 높이가 없어 지어냈다. */
  guessed: boolean
  name?: string
}
export type Road = {
  cls: string
  lanes: number
  oneway: boolean
  w: number
  a: number
  b: number
  pts: P2[]
  name?: string
}
export type Path = { cls: string; w: number; cross: boolean; pts: P2[] }
export type Area = { kind: 'water' | 'park'; ring: P2[] }
export type Spot = { kind: string; p: P2; name?: string; sub?: string }

/** 동네 하나의 지도. 좌표는 가운데에서 잰 m이고 x는 동쪽, z는 남쪽이다. */
export type PlaceData = {
  name: string
  lat: number
  lon: number
  radius: number
  fetched: string
  buildings: Building[]
  roads: Road[]
  paths: Path[]
  areas: Area[]
  nodes: Spot[]
}
export const emptyPlace = (): PlaceData => ({
  name: '',
  lat: 0,
  lon: 0,
  radius: 200,
  fetched: '',
  buildings: [],
  roads: [],
  paths: [],
  areas: [],
  nodes: [],
})

/** 바닥에 번진 불빛. */
export type Glow = {
  x: number
  z: number
  dx: number
  dz: number
  len: number
  wid: number
  color: string
  k: number
}
/** 카메라가 있는 자리. yaw 0은 북쪽을 본다. */
export type View = { x: number; y: number; z: number; yaw: number; pitch: number; drone: boolean }

/** scene.json에서 키트가 쓰는 값. 검사는 서버가 한다. */
export type SceneSettings = {
  title: string
  start?: { x: number; z: number; heading?: number }
  traffic?: number
  people?: number
  snow?: number
  signs?: number
}
/** 부모가 틀에 넘기는 것. files의 값은 base64다. */
export type ScenePayload = {
  kit: string
  settings: SceneSettings
  place: PlaceData | null
  files: Record<string, string>
  credits: string[]
  view?: View
  low?: boolean
  /** 찍기: 조작 화면을 숨긴다. */
  shot?: boolean
  lang?: 'ko' | 'en'
}
