import type { MenuLine } from '@pitter/protocol'
import type { MenuItemConstructorOptions } from 'electron'
import { expect, test, vi } from 'vitest'

// 만들기만 하고 띄우지 않는지 본다. 역할만 준 항목의 이름은 빌드한 앱에서 확인한다(capture-cli.test.ts).
const build = vi.hoisted(() => (template: MenuItemConstructorOptions[]): object => ({
  items: template.map((i) => ({
    label: i.label ?? `역할:${i.role ?? i.type}`,
    type: i.type ?? 'normal',
    enabled: i.enabled ?? true,
    visible: true,
    checked: i.checked ?? false,
    accelerator: i.accelerator,
    submenu: Array.isArray(i.submenu) ? build(i.submenu) : undefined,
    click: () => {
      throw new Error('메뉴 항목을 눌렀다')
    },
  })),
}))
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: build },
  BrowserWindow: class {},
  Tray: class {
    constructor() {
      throw new Error('트레이를 만들었다')
    }
  },
  nativeImage: {},
}))
const { captureMenus } = await import('../src/menu-list.js')

const names = (all: MenuLine[]): unknown[] => all.map((m) => (m.items ? [m.label, names(m.items)] : m.label))
/** 메뉴가 바뀌면 여기서 멈춘다. */
const TABLE = '메뉴가 바뀌었다. scripts/cli-parity.json의 manual에도 맞는 줄이 있는지 보고 고친다.'

test('앱 메뉴', () => {
  const ko = captureMenus(true)('app', 'ko')
  expect(names(ko), TABLE).toEqual([
    [
      'Pitter',
      ['Pitter에 관하여', '업데이트 확인…', '설정…', 'Pitter 가리기', '역할:hideOthers', '역할:unhide', 'Pitter 종료'],
    ],
    ['파일', ['새 터미널', '새 브라우저 탭', '닫은 브라우저 탭 다시 열기', '빠른 이동…', '탭 닫기']],
    '역할:editMenu',
    ['보기', ['새로고침', 'Pitter 화면 다시 읽기', '역할:toggleDevTools', '역할:togglefullscreen']],
    '역할:windowMenu',
  ])
  expect(ko[0]!.items![2]).toEqual({ label: '설정…', keys: 'CmdOrCtrl+,', enabled: true })
  // 새 판을 확인할 수 없는 앱에는 실제 메뉴에도 항목이 없다.
  const en = captureMenus(false)('app', 'en')
  expect(en[0]!.items!.map((i) => i.label)).not.toContain('Check for Updates…')
  expect(en[1]!.items![0]!.label).toBe('New Terminal')
})

test('트레이 메뉴는 예시 기기를 보인다', () => {
  expect(names(captureMenus(true)('tray', 'ko')), TABLE).toEqual([
    'Pitter 열기',
    '업데이트 확인…',
    '● 예시 맥 — 연결됨',
    '○ 예시 PC — 연결 끊김',
    '종료',
  ])
  expect(names(captureMenus(false)('tray', 'en'))).toContain('● Example Mac — Connected')
})

test('우클릭 메뉴는 자리마다 다르다', () => {
  const page = Object.fromEntries(
    captureMenus(true)('page', 'ko').map((m) => [m.label, m.items!.map((i) => i.label)] as const),
  )
  expect(Object.keys(page)).toEqual(['빈 곳', '링크', '그림', '입력칸', '선택한 글'])
  expect(page['빈 곳'], TABLE).toEqual([
    '뒤로',
    '앞으로',
    '새로고침',
    '인쇄…',
    '기본 브라우저에서 페이지 열기',
    '페이지 주소 복사',
    '검사',
  ])
  expect(page['링크']![0]).toBe('새 탭에서 링크 열기')
  expect(page['그림']).toContain('이미지 저장')
  expect(page['입력칸']).toContain('서식 없이 붙여넣기')
  expect(page['선택한 글']![1]).toBe('Google에서 “선택한 글” 검색')
})
