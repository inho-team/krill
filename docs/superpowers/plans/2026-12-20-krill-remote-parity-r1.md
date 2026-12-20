# krill 원격 동등화 R1(태블릿 배치와 폰의 빠진 기능) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** iPad를 세로로 들어도 krill을 편하게 쓰고, 폰에서 파일 탐색·Git 전체·분할 터미널을 쓴다.

**Architecture:** `App`은 폭에 따라 양옆 패널을 고정하거나 서랍으로 연다. 폰 화면은 데스크톱의 `FilesPanel`과 `GitPanel`을 전체 화면으로 감싸 재사용한다. 서버와 프로토콜은 바꾸지 않는다.

**Tech Stack:** TypeScript, React 19, xterm.js, vitest, Testing Library, Playwright

**Spec:** [원격 동등화 설계](../specs/2026-12-20-krill-remote-parity-design.md) 3, 5, 6, 8(R1), 9절

## Global Constraints

- 바꾸는 곳은 `apps/web`과 문서뿐이다.
- 폭: 640 이하 폰, 641–899 양쪽 서랍, 900–1159 오른쪽만 서랍, 1160 이상 데스크톱.
- 1440×900과 390×844의 기존 시안 좌표 시험을 고치지 않고 통과한다.
- 새 터치 대상은 44px 이상. 문구는 `ko.ts`와 `en.ts`에 모두 둔다. 코드 주석은 한국어.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.
- **시작 조건:** PR #89(`agent-status`)가 `App.tsx`, `SessionScreen.tsx`, `SpacesScreen.tsx`를 함께 바꾼다. #89가 `main`에 합쳐진 뒤 이 브랜치를 맞추고 시작한다.

## Review Focus

1. 서랍을 연 채 기기를 돌려 폭이 바뀜: 어두운 막이 남지 않고 패널이 제자리에 보여야 한다. → Task 1
2. 맥의 좁은 창에서 내 브라우저 탭을 보며 서랍을 엶: 네이티브 페이지가 서랍을 덮지 않아야 한다. → Task 1
3. 길게 누르는 중에 탭 줄을 스크롤함: 메뉴가 열리지 않아야 한다. → Task 2
4. 화면 자판이 열림: 터미널 마지막 줄과 단축키 줄이 자판 위에 보여야 하고, 브라우저 공간에서 높이를 두 번 빼지 않아야 한다. → Task 3
5. 폰에서 보던 분할 칸이 끝나거나 닫힘: 빈 화면 대신 남은 칸을 보여야 한다. → Task 5

## 파일

| 파일 | 맡는 일 |
| --- | --- |
| `src/chrome/panel-layout.ts`(새로) | 폭 → 패널 배치 |
| `src/chrome/SidePanel.tsx`(새로) | 패널 하나를 고정하거나 서랍으로 그림 |
| `src/theme/long-press.ts`(새로) | 길게 누르기 |
| `src/theme/keyboard-inset.ts`(새로) | 자판이 가린 높이(`MobileSpacePane`에서 옮김) |
| `src/chrome/tab-menu.ts`(새로) | 탭 문맥 메뉴 항목(`App.tsx`에서 옮김) |
| `src/mobile/PanelScreen.tsx`(새로) | 파일·Git 패널의 폰 전체 화면 틀 |

경로는 모두 `apps/web/` 아래다.

---

### Task 1: 폭에 따른 패널 배치

**Files:** Create `src/chrome/panel-layout.ts`, `src/chrome/SidePanel.tsx`, `test/panel-layout.test.tsx` · Modify `src/App.tsx`, `src/chrome/Header.tsx`, `src/theme/icons.tsx`, `src/i18n/{ko,en}.ts`

**Interfaces (Produces):**

```ts
export type PanelLayout = { left: 'docked' | 'drawer'; right: 'docked' | 'drawer' }
export function panelLayoutFor(width: number): PanelLayout
export function usePanelLayout(): PanelLayout            // window resize를 듣는다
export function SidePanel(p: {
  side: 'left' | 'right'; mode: 'docked' | 'drawer'; open: boolean
  label: string; onClose(): void; children: ReactNode
}): ReactNode
// Header에 더하는 props. 없으면 버튼이 없다.
onLeft?(): void; onRight?(): void
```

- [ ] **Step 1: 실패하는 시험**

```tsx
test.each([
  [641, 'drawer', 'drawer'], [899, 'drawer', 'drawer'],
  [900, 'docked', 'drawer'], [1159, 'docked', 'drawer'],
  [1160, 'docked', 'docked'],
])('폭 %i', (w, left, right) => expect(panelLayoutFor(w)).toEqual({ left, right }))
```

`App`을 820으로 그리는 시험도 쓴다(`window.innerWidth`를 바꾸고 `resize`를 보낸다).
  - `서랍은 닫힌 채 시작하고 헤더 버튼으로 연다`: 처음에 `role=dialog` 없음 → `Open left panel`을 누르면 이름이 `Left panel`인 dialog가 있음
  - `세션·터미널·파일을 열면 닫히고, 폴더를 펼치면 그대로다`
  - `바깥과 Escape로 닫힌다`
  - `연 채 1440으로 바뀌면 dialog와 막이 사라지고 패널은 보인다`
  - `서랍이 열리면 useCovered가 true다`

- [ ] **Step 2:** `pnpm --filter @krill/web test panel-layout` → 모듈이 없어 실패
- [ ] **Step 3: 구현.** `docked`면 지금의 `<aside data-region>` 모양과 크기를 그대로 낸다. `drawer`면 열렸을 때만 그리고, `role="dialog"`를 줘 `useCovered`가 네이티브 페이지를 떼게 한다. 폭은 왼쪽 300, 오른쪽 `min(380px, 88vw)`. 문구: `왼쪽 패널 열기`/`Open left panel`, `오른쪽 패널 열기`/`Open right panel`, `왼쪽 패널`/`Left panel`, `오른쪽 패널`/`Right panel`. 헤더 버튼은 44×44.
- [ ] **Step 4:** 같은 시험과 `pnpm --filter @krill/web e2e chrome.spec.ts` 통과(1440 좌표 변화 없음)
- [ ] **Step 5:** `pnpm check`, 커밋 `web(chrome): 좁은 화면에서 양옆 패널을 서랍으로 열기`

### Task 2: 손가락으로 쓰는 탭 메뉴와 분할

**Files:** Create `src/theme/long-press.ts`, `test/long-press.test.tsx` · Modify `src/chrome/TabRow.tsx`, `src/terminal/SplitView.tsx`, `src/theme/tokens.css`, `test/SplitView.test.tsx`

**Interfaces (Produces):**

```ts
/** 터치로 500ms 누르면 onLong. 10px 넘게 움직이거나 취소되면 그만둔다. 마우스는 무시한다. */
export function useLongPress(onLong: (x: number, y: number) => void): {
  onPointerDown(e: PointerEvent): void; onPointerMove(e: PointerEvent): void
  onPointerUp(e: PointerEvent): void; onPointerCancel(e: PointerEvent): void
  onClickCapture(e: MouseEvent): void   // 길게 누른 뒤의 click 한 번을 막는다
}
```

- [ ] **Step 1: 실패하는 시험**(가짜 시계)
  - `500ms 누르면 좌표와 함께 한 번 부른다`, `뗀 뒤의 click은 탭을 바꾸지 않는다`
  - `11px 움직이면 부르지 않는다`, `pointercancel이면 부르지 않는다`, `마우스는 부르지 않는다`
  - `SplitView`: 기존 끌기 시험을 pointer 이벤트로 바꾸고 기대값(0.24, 0.76)은 그대로 둔다. `pointercancel 뒤의 움직임은 크기를 바꾸지 않는다`를 더한다
- [ ] **Step 2:** `pnpm --filter @krill/web test long-press SplitView` → 실패
- [ ] **Step 3: 구현.** `SplitView`는 pointer 이벤트와 `touchAction: 'none'`을 쓰고, 손잡이는 `(pointer: coarse)`에서 양옆 12px로 넓힌다. `tokens.css`에 `@media (hover: none) { .hover-plus { opacity: 1 } }`를 더한다. 탭에는 `-webkit-touch-callout: none`과 `user-select: none`을 준다.
- [ ] **Step 4:** 시험 통과
- [ ] **Step 5:** `pnpm check`, 커밋 `web(chrome): 탭 메뉴와 분할 크기를 손가락으로 조작`

### Task 3: 안전 영역, 자판, 단축키 줄

**Files:** Create `src/theme/keyboard-inset.ts`, `test/keyboard-inset.test.tsx` · Modify `src/App.tsx`, `src/mobile/MobileApp.tsx`, `src/browser/MobileSpacePane.tsx`, `src/terminal/TerminalPane.tsx`, `src/main.tsx`

**Interfaces (Produces):**

```ts
export function useKeyboardInset(on?: boolean): number   // 기본 true. 계산식은 지금 MobileSpacePane의 것
// TerminalPane에 더하는 prop. 기본값은 mobile
keys?: boolean
```

- [ ] **Step 1: 실패하는 시험**
  - `visualViewport가 300 줄면 앱 뿌리 높이가 300 줄고, 돌아오면 복원된다`(`App`, `MobileApp` 각각)
  - `브라우저 공간에서 자판 높이를 한 번만 뺀다`
  - `등록한 기기의 터치 화면이면 넓은 배치에도 단축키 줄이 있다`, `맥 창에는 없다`
- [ ] **Step 2:** `pnpm --filter @krill/web test keyboard-inset` → 실패
- [ ] **Step 3: 구현.** 자판 높이는 `App`과 `MobileApp`의 뿌리에서만 빼고 `MobileSpacePane`의 계산은 없앤다. `App` 뿌리는 `100dvh`로 바꾸고 네 방향 `env(safe-area-inset-*)` 여백을 준다. `main.tsx`는 `who.kind === 'device' && matchMedia('(pointer: coarse)').matches`일 때 넓은 배치의 `TerminalPane`에 `keys`를 준다.
- [ ] **Step 4:** 새 시험과 `mobile-space.test.tsx`, `pnpm --filter @krill/web e2e mobile-mock.spec.ts` 통과
- [ ] **Step 5:** `pnpm check`, 커밋 `web(remote): 태블릿의 안전 영역과 화면 자판 처리`

### Task 4: 폰의 파일과 Git 전체 화면

**Files:** Create `src/mobile/PanelScreen.tsx`, `test/mobile-panels.test.tsx` · Modify `src/mobile/MobileApp.tsx`, `src/mobile/SpacesScreen.tsx`, `src/mobile/ChangesScreen.tsx`, `src/theme/tokens.css`, `src/i18n/{ko,en}.ts`

**Interfaces:**

```ts
// Consumes: FilesPanel, GitPanel, useGit (지금 그대로)
// Produces
export function PanelScreen(p: { store: KrillStore; kind: 'files' | 'git'; onBack(): void; onOpened(): void }): ReactNode
// SpacesScreen: onFiles?(): void   ChangesScreen: onAll?(): void
```

- [ ] **Step 1: 실패하는 시험**
  - `Spaces의 파일 버튼 → 폴더 펼치기 → 파일을 누르면 file 탭이 열리고 세션 화면으로 간다`
  - `워크트리를 고르지 않았으면 고르는 목록이 먼저 나온다`
  - `Changes의 모든 Git 기능 → 브랜치 메뉴에서 고르면 { op: 'switch' }를 보낸다`
  - `파일 하나만 스테이지하고 Commit & push하면 그 파일만 커밋에 들어간다`
  - `뒤로 가면 파일은 Spaces, Git은 Changes로 돌아간다`
- [ ] **Step 2:** `pnpm --filter @krill/web test mobile-panels` → 실패
- [ ] **Step 3: 구현.** 머리는 `ChangesScreen`과 같은 모양(뒤로 44, 제목 22px)이다. 워크트리 고르는 목록은 `ChangesScreen`에서 떼어 함께 쓴다. 본문을 `data-touch`로 감싸고 `tokens.css`에서 그 안의 버튼 최소 높이를 44px, 입력칸 글자를 16px(iOS 확대 방지)로 한다. 문구: `파일`/`Files`, `모든 Git 기능`/`All Git actions`.
- [ ] **Step 4:** 새 시험과 기존 `mobile.test.tsx` 통과
- [ ] **Step 5:** `pnpm check`, 커밋 `web(mobile): 폰에서 파일 탐색과 Git 전체 기능`

### Task 5: 폰의 분할 터미널과 탭 메뉴

**Files:** Create `src/chrome/tab-menu.ts`, `test/mobile-split.test.tsx` · Modify `src/App.tsx`, `src/main.tsx`, `src/mobile/SessionScreen.tsx`, `src/api/store.ts`

**Interfaces (Produces):**

```ts
// tab-menu.ts (App.tsx의 MenuItem, tabMenuItems를 옮김. 터미널 항목이 쓸 칸을 받는다)
export type MenuItem = { label: string; danger?: boolean; disabled?: boolean; run(): void }
export function tabMenuItems(store: KrillStore, tab: Tab, t: Translate, pane?: Pane): MenuItem[]
// store.ts: 폰에서 보는 칸. TerminalTab에 shown?: string(paneKey)
showPane(tabId: string, pane: Pane): void
export function shownPane(tab: TerminalTab): Pane | undefined   // shown이 없거나 사라졌으면 마지막 칸
```

- [ ] **Step 1: 실패하는 시험**
  - `칸이 하나면 칸 줄이 없고, 둘이면 있다`
  - `칸을 고르면 그 터미널만 그린다`(`renderTab`이 낸 `data-terminal`이 하나)
  - `보던 칸이 사라지면 마지막 칸을 보인다`
  - `⋮의 오른쪽으로 분할이 terminal.open을 보내고 새 칸을 보인다`
  - `⋮에 데스크톱과 같은 항목이 있고, 터미널 끝내기는 보고 있는 칸을 끝낸다`
- [ ] **Step 2:** `pnpm --filter @krill/web test mobile-split` → 실패
- [ ] **Step 3: 구현.** `main.tsx`의 폰 `renderTab`은 `tab.panes.at(-1)` 대신 `shownPane(tab)`을 쓴다. 보이는 칸만 마운트해 폰 크기가 그 칸에만 걸리게 한다. `splitRight`는 새 칸을 `shown`으로 둔다. 데스크톱 메뉴는 `pane` 없이 불러 지금처럼 마지막 칸을 쓴다.
- [ ] **Step 4:** 새 시험과 `store-phone.test.ts`, `SplitView.test.tsx` 통과
- [ ] **Step 5:** `pnpm check`, 커밋 `web(mobile): 폰에서 분할 터미널과 탭 메뉴`

### Task 6: 화면 확인과 결과 문서

**Files:** Create `e2e/tablet-mock.spec.ts`, `docs/analysis/NN-remote-parity-r1.md`(NN은 합칠 때 빈 번호) · Modify `docs/analysis/README.md`

- [ ] **Step 1: 태블릿 e2e**(`?mock=1&device=1&lang=en`)
  - 820×1180: `[data-region=center]` 폭 820, 왼쪽 서랍을 열어 터미널을 누르면 서랍이 닫히고 터미널이 보임
  - 1024×1366: 왼쪽 260 고정, 가운데 700 이상, 오른쪽은 서랍
  - 1180×820: 양쪽 고정, 가운데 570 이상
  - 네 폭(390, 820, 1024, 1180)에서 `document.documentElement.scrollWidth <= innerWidth`
- [ ] **Step 2:** `pnpm --filter @krill/web e2e`와 `e2e:pwa` 모두 통과
- [ ] **Step 3: 시뮬레이터 확인.** iPad와 iPhone의 Safari에서 실제 서버(시험용 워크트리만)를 열어 서랍, 길게 누르기, 분할 끌기, 화면 자판, 한글 입력, 회전을 본다. 못 본 항목은 못 봤다고 적는다.
- [ ] **Step 4:** 결과 문서에 통과한 것, 고친 것, 남은 한계를 적는다. `pnpm check`, 커밋 `docs(analysis): 원격 동등화 R1 결과`
- [ ] **Step 5: 멈춘다.** 맥북 krill에 설치할지 사용자에게 묻고, 사용자가 iPad와 폰에서 써 본 피드백을 받은 뒤 R2를 계획한다.

## 하지 않는 것

원격 관리와 추가 잠금(R2), 내 브라우저 탭과 폰의 워크플로우 자유 편집(R3), 네이티브 앱, 서버 변경
