import { SKIN_COLORS, SKIN_NAMES, SKINS, type SkinColors } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'

/** 스킨 고르기. 칸마다 그 스킨의 색을 작은 화면으로 보인다. 지금 테마(다크·라이트)의 색이다. */
export function SkinPicker() {
  const { t, lang } = useI18n()
  const { settings, light, patch } = usePitterSettings()
  return (
    <div className="skin-picker">
      <div>
        <span id="skin-title">{t('settings.skin')}</span>
        <small>{t('settings.skinDesc')}</small>
      </div>
      <div role="group" aria-labelledby="skin-title">
        {SKINS.map((id) => (
          <button
            key={id}
            type="button"
            data-skin-option={id}
            aria-pressed={settings.skin === id}
            onClick={() => void patch({ skin: id })}
          >
            <Preview colors={SKIN_COLORS[id][light ? 'light' : 'dark']} />
            {SKIN_NAMES[id][lang]}
          </button>
        ))}
      </div>
    </div>
  )
}

/** 왼쪽 목록, 대화, 단추를 그 자리에 놓은 작은 화면. */
function Preview({ colors: c }: { colors: SkinColors }) {
  return (
    <svg viewBox="0 0 96 60" aria-hidden="true">
      <rect width="96" height="60" fill={c.deep} />
      <rect width="96" height="10" fill={c.brandBar} />
      <rect y="10" width="30" height="50" fill={c.brandSide} />
      <rect x="5" y="17" width="20" height="7" rx="2" fill={c.brandSelected} />
      <rect x="8" y="19.5" width="12" height="2" rx="1" fill={c.brandOn} />
      <rect x="8" y="29" width="14" height="2" rx="1" fill={c.brandMuted} />
      <rect x="8" y="36" width="10" height="2" rx="1" fill={c.brandMuted} />
      <rect x="37" y="18" width="42" height="2.5" rx="1" fill={c.strong} />
      <rect x="37" y="25" width="34" height="2" rx="1" fill={c.body} />
      <rect x="37" y="31" width="18" height="2" rx="1" fill={c.accentText} />
      <rect x="66" y="44" width="23" height="10" rx="3" fill={c.accentFill} />
      <rect x="71" y="48" width="13" height="2" rx="1" fill={c.accentOn} />
    </svg>
  )
}
