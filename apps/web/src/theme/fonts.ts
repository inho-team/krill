// 시안 글꼴을 앱에 넣는다(설계 5.3). 시안이 합성하던 700도 실제 파일로 넣는다.
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/noto-sans-kr/400.css'
import '@fontsource/noto-sans-kr/500.css'
import '@fontsource/noto-sans-kr/600.css'
import '@fontsource/noto-sans-kr/700.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/jetbrains-mono/700.css'

/** 화면 글꼴. 맥·아이폰은 한글을 시스템 글꼴로, 그 글꼴이 없는 기기는 앱에 넣은 Noto Sans KR로 그린다. */
export const UI_FONT = "var(--app-family, Inter, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif)"
