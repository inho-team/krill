import {
  DEFAULT_SETTINGS,
  mergeSettings,
  storedSkin,
  SKIN_COLORS,
  type PitterSettings,
  type SettingsPatch,
} from '@pitter/protocol'

/** index.html의 첫 스크립트도 이 이름으로 읽는다. */
const KEY = 'pitter.look'

/** 마지막으로 본 화면의 색을 이 기기에 남긴다. 다음에 켤 때 서버의 설정을 읽기 전부터 같은 색으로 그린다. */
export function rememberLook({ skin, theme, accent }: PitterSettings): void {
  const { dark, light } = SKIN_COLORS[skin]
  try {
    localStorage.setItem(KEY, JSON.stringify({ skin, theme, accent, ground: [dark.canvas, light.canvas] }))
  } catch {
    // 저장소가 막혀 있으면 다음에 켤 때 기본 스킨으로 시작했다가 바뀐다.
  }
}

/** 설정을 읽기 전에 쓸 값. 색 말고는 기본값이다. */
export function firstSettings(): PitterSettings {
  try {
    const { skin, theme, accent } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as SettingsPatch
    return mergeSettings(DEFAULT_SETTINGS, { skin: storedSkin(skin), theme, accent })
  } catch {
    return DEFAULT_SETTINGS
  }
}
