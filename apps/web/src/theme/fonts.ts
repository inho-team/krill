// Bundles the mockup fonts in the app (design 5.3). The 700 weight the mockup synthesized is also included as a real file.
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

/** UI font. Mac and iPhone draw Hangul with the system font; devices without it use the bundled Noto Sans KR. */
export const UI_FONT = "var(--app-family, Inter, 'Apple SD Gothic Neo', 'Noto Sans KR', system-ui, sans-serif)"
