import * as z from 'zod'

// 크롬 확장 프로그램. 데스크톱 앱과 그 창 사이에서만 오가고 서버의 HTTP로는 나가지 않는다.
// 모양은 orca의 shared/browser/extensions/*-types.ts를 따른다.

export type ExtensionInfo = {
  id: string
  name: string
  version: string
  source: 'webstore' | 'unpacked'
  path: string
  enabled: boolean
  /** 화면은 chrome-extension: 그림을 읽지 못하므로 data URL로 준다. */
  iconDataUrl: string | null
  hasOptionsPage: boolean
  permissions: string[]
  /** 이 프로필에서 마지막으로 켜지 못한 이유. */
  loadError: string | null
  /** 새 권한을 물어야 해서 미룬 업데이트. */
  heldUpdateVersion: string | null
}
/** on: 이 프로필에서 확장을 쓴다. broken: 묶음을 열지 못했다. */
export type ExtensionList = { on: boolean; broken?: true; extensions: ExtensionInfo[] }

/** 도구 막대의 단추 하나. 탭마다 다를 수 있다. */
export type ExtensionButton = {
  extensionId: string
  name: string
  title: string
  iconDataUrl: string | null
  badgeText: string
  badgeBackgroundColor: string | null
  badgeTextColor: string | null
  enabled: boolean
  hasPopup: boolean
  pinned: boolean
  hasOptionsPage: boolean
  source: 'webstore' | 'unpacked'
}
export type ExtensionBar = { profileId: string; actions: ExtensionButton[] }

export type ExtensionMenuItem = {
  key: string
  title: string
  type: 'normal' | 'checkbox' | 'radio' | 'separator'
  checked: boolean
  enabled: boolean
  children: ExtensionMenuItem[]
}
/** token은 무엇을 눌렀는지 main이 기억하는 이름이다. */
export type ExtensionMenu = { token: string; groups: { extensionId: string; items: ExtensionMenuItem[] }[] }

/** 확장이 페이지 옆에 연 칸. browserPageId가 없으면 그 탭의 어느 페이지에서나 보인다. */
export type ExtensionPanel = {
  id: string
  workspaceId: string
  browserPageId?: string
  hiddenOnPageIds?: string[]
  extensionId: string
  name: string
  iconDataUrl: string | null
}

export type ExtensionPrompt = {
  requestId: string
  /** permissions: 이미 설치한 확장이 권한을 더 달라고 한다. */
  kind: 'install' | 'uninstall' | 'permissions'
  name: string
  iconDataUrl: string | null
  permissions: string[]
  hostPermissions: string[]
  profileLabel: string | null
  extensions?: { name: string; iconDataUrl: string | null }[]
}

/** 화면이 스스로 말을 붙이는 실패. 그 밖에는 error를 그대로 보인다. */
export type ExtensionFail = 'off' | 'bad_input' | 'no_profile' | 'already' | 'cancelled' | 'other'
export type ExtensionResult = { ok: true; name?: string } | { ok: false; why: ExtensionFail; error?: string }

/** 다른 브라우저에서 가져온 결과. reason은 화면에 그대로 보일 글이다. */
export type ExtensionImported =
  | { ok: true; installed: string[]; already: number; skipped: { id: string; name: string; reason: string }[] }
  | Extract<ExtensionResult, { ok: false }>

/** main → 화면. */
export type ExtensionNews =
  | { kind: 'list' }
  | { kind: 'bar'; profileId: string }
  | { kind: 'popup'; pageId: string; extensionId: string }
  | { kind: 'panels'; panels: ExtensionPanel[] }
  | { kind: 'prompt'; prompt: ExtensionPrompt }
  | { kind: 'promptClosed'; requestId: string }
  /** 확장이 이 탭을 앞으로 가져오라고 한다. */
  | { kind: 'show'; pageId: string }

const profile = z.string().min(1).max(100)
const page = z.string().min(1).max(100)
/** 크롬의 확장 id. */
const id = z.string().regex(/^[a-p]{32}$/)
const token = z.string().min(1).max(100)
const side = z.number().finite()
const anchor = z.object({ x: side, y: side, width: side.nonnegative(), height: side.nonnegative() }).strict()

export const ExtensionAct = z.discriminatedUnion('do', [
  z.object({ do: z.literal('list'), profile }).strict(),
  /** 프로필에서 확장을 쓰기 시작하거나 그만둔다. 그만두면 확장과 그 자료를 지운다. */
  z.object({ do: z.literal('use'), profile, on: z.boolean() }).strict(),
  z.object({ do: z.literal('store'), profile, input: z.string().min(1).max(2048) }).strict(),
  /** 이 맥의 크로미엄 브라우저에 깔린 것을 웹 스토어에서 받아 더한다. 확장을 쓰지 않던 프로필이면 켠다. */
  z
    .object({ do: z.literal('import'), profile, source: z.string().min(1).max(50), from: z.string().min(1).max(300) })
    .strict(),
  /** 웹 스토어를 이 프로필의 새 탭에서 연다. */
  z.object({ do: z.literal('storePage'), profile }).strict(),
  /** 폴더는 main이 창을 띄워 고르게 한다. */
  z.object({ do: z.literal('unpacked'), profile }).strict(),
  z.object({ do: z.literal('enable'), profile, id, on: z.boolean() }).strict(),
  z.object({ do: z.literal('remove'), id }).strict(),
  z.object({ do: z.literal('reload'), id }).strict(),
  z.object({ do: z.literal('review'), id }).strict(),
  z.object({ do: z.literal('options'), profile, id }).strict(),
  z.object({ do: z.literal('bar'), page }).strict(),
  z.object({ do: z.literal('pin'), profile, id, on: z.boolean() }).strict(),
  /** anchor는 화면에 있는 단추의 자리. popupOnly는 확장이 스스로 연 창이다. */
  z.object({ do: z.literal('press'), page, id, anchor, popupOnly: z.boolean().optional() }).strict(),
  z.object({ do: z.literal('menu'), profile, id, page: page.optional() }).strict(),
  z.object({ do: z.literal('menuClick'), token, id, key: z.string().min(1).max(4096) }).strict(),
  z.object({ do: z.literal('panels') }).strict(),
  z.object({ do: z.literal('panelShown'), panel: token, page }).strict(),
  z.object({ do: z.literal('panelClose'), panel: token }).strict(),
  z.object({ do: z.literal('answer'), requestId: token, ok: z.boolean() }).strict(),
])
export type ExtensionAct = z.infer<typeof ExtensionAct>
export type ExtensionReply<T extends ExtensionAct['do'] = ExtensionAct['do']> = T extends 'list'
  ? ExtensionList
  : T extends 'bar'
    ? ExtensionBar | null
    : T extends 'menu'
      ? ExtensionMenu | null
      : T extends 'panels'
        ? ExtensionPanel[]
        : T extends 'import'
          ? ExtensionImported
          : ExtensionResult
