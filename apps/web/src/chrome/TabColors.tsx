import { TAB_COLORS } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import './tab-row.css'

/** The color row below the tab menu. */
export function TabColors({ value, onPick }: { value: string | undefined; onPick(color: string | undefined): void }) {
  const { t } = useI18n()
  const swatch = (name: 'none' | (typeof TAB_COLORS)[number][0], color?: string) => (
    <button
      key={name}
      role="menuitemradio"
      aria-checked={value === color}
      aria-label={t(`tabs.color.${name}`)}
      title={t(`tabs.color.${name}`)}
      className={color ? undefined : 'none'}
      style={color ? { background: color } : undefined}
      onClick={() => onPick(color)}
    />
  )
  return (
    <div role="group" aria-label={t('tabs.color')}>
      <div role="separator" style={{ height: 1, margin: '5px 4px', background: 'var(--line)' }} />
      <div style={{ padding: '4px 10px', fontSize: 12, color: 'var(--muted)' }}>{t('tabs.color')}</div>
      <div className="tab-colors">
        {swatch('none')}
        {TAB_COLORS.map(([name, color]) => swatch(name, color))}
      </div>
    </div>
  )
}
