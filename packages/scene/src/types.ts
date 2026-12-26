export type P2 = [number, number]

export type Building = {
  type: string
  ring: P2[]
  holes: P2[][]
  h: number
  /** The map has no height, so it was made up. */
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

/** The map of one place. Coordinates are in m from the center, x is east and z is south. */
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

/** Light spread on the ground. */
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
/** Where the camera is. yaw 0 looks north. */
export type View = { x: number; y: number; z: number; yaw: number; pitch: number; drone: boolean }

/** The values of scene.json that the kit uses. The server validates them. */
export type SceneSettings = {
  title: string
  start?: { x: number; z: number; heading?: number }
  traffic?: number
  people?: number
  snow?: number
  signs?: number
}
/** What the parent hands to the frame. The values of files are base64. */
export type ScenePayload = {
  kit: string
  settings: SceneSettings
  place: PlaceData | null
  files: Record<string, string>
  credits: string[]
  view?: View
  low?: boolean
  /** Capture: hides the controls. */
  shot?: boolean
  lang?: 'ko' | 'en'
}
