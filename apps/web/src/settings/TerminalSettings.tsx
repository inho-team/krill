import { defaultWordSeparator, type PitterSettings } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { FONTS, terminalFontOf } from './appearance.js'
import { useMobileLayout } from '../mobile/layout.js'
import { terminalOptions } from '../terminal/pane-preferences.js'
import { card, select, Row, Segment } from './SettingsControls.js'
const historyPresets = [1000, 5000, 10000, 20000, 25000, 50000]
function HistorySettings({ rows }: { rows: number }) {
  const { t } = useI18n()
  const { patch } = usePitterSettings()
  const [custom, choose] = useState(!historyPresets.includes(rows))
  const [draft, edit] = useState(String(rows))
  const n = Number(draft)
  return (
    <>
      <Row title={t('settings.scrollback')} desc={t('settings.scrollHint')} last={!custom}>
        <select
          aria-label={t('settings.scrollback')}
          style={select}
          value={custom ? 'custom' : rows}
          onChange={(e) => {
            const value = e.target.value
            choose(value === 'custom')
            if (value !== 'custom') void patch({ scrollback: Number(value) })
          }}
        >
          {historyPresets.map((n) => (
            <option key={n} value={n}>
              {t('settings.lines', { n: n.toLocaleString('en-US') })}
            </option>
          ))}
          <option value="custom">{t('settings.customRows')}</option>
        </select>
      </Row>
      {custom && (
        <form
          className="project-field history-count"
          onSubmit={(e) => {
            e.preventDefault()
            void patch({ scrollback: n })
          }}
        >
          <label>
            <span>{t('settings.historyRows')}</span>
            <input
              type="number"
              value={draft}
              min={1000}
              max={50000}
              required
              step={1}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <button disabled={n === rows || !Number.isInteger(n) || n < 1000 || n > 50000}>{t('file.save')}</button>
        </form>
      )}
    </>
  )
}
function WordSeparators({ value }: { value: string }) {
  const { t } = useI18n()
  const { patch } = usePitterSettings()
  const [draft, edit] = useState(value)
  const next = draft || defaultWordSeparator
  return (
    <form
      data-setting="terminalWordSeparator"
      className="project-field"
      onSubmit={(e) => {
        e.preventDefault()
        void patch({ terminalWordSeparator: next })
      }}
    >
      <label>
        <span>
          {t('settings.terminalWordSeparator')}
          <small>{t('settings.separatorHint')}</small>
        </span>
        <input
          className="mono"
          aria-label={t('settings.terminalWordSeparator')}
          value={draft}
          maxLength={256}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button disabled={next === value}>{t('file.save')}</button>
      <button
        type="button"
        disabled={value === defaultWordSeparator && draft === value}
        onClick={() => {
          edit(defaultWordSeparator)
          void patch({ terminalWordSeparator: defaultWordSeparator })
        }}
      >
        {t('settings.default')}
      </button>
    </form>
  )
}
export function TerminalSettings() {
  const { t } = useI18n()
  const { settings, light, patch } = usePitterSettings()
  const { fontWeight, lineHeight } = terminalOptions(settings, useMobileLayout(), light)
  return (
    <>
      <div
        className="settings-preview"
        role="img"
        aria-label={t('settings.preview')}
        style={{
          ...terminalFontOf(settings),
          fontWeight,
          lineHeight,
          flex: 'none',
        }}
      >
        <span style={{ color: 'var(--green)' }}>pitter</span> git status --short
        <br />
        <span style={{ color: 'var(--accent)' }}> M</span> src/main.ts
        <br />
        <span style={{ color: 'var(--green)' }}>pitter</span>{' '}
        <i data-shape={settings.cursorStyle} data-blink={settings.cursorBlink} />
      </div>
      <div style={card}>
        <Row
          title={t('settings.terminalFont')}
          {...(settings.terminalFont === 'd2coding' ? { desc: t('settings.d2codingNote') } : {})}
        >
          <select
            aria-label={t('settings.terminalFont')}
            value={`${settings.terminalFont}:${settings.terminalSize}`}
            onChange={(e) => {
              const [font, size] = e.target.value.split(':')
              void patch({
                terminalFont: font as PitterSettings['terminalFont'],
                terminalSize: Number(size) as PitterSettings['terminalSize'],
              })
            }}
            style={select}
          >
            {FONTS.flatMap((f) =>
              Array.from({ length: 25 }, (_, i) => 8 + i).map((size) => (
                <option key={`${f.font}:${size}`} value={`${f.font}:${size}`}>
                  {`${f.label} · ${size}`}
                </option>
              )),
            )}
          </select>
        </Row>
        <Row title={t('settings.cursorStyle')}>
          <Segment
            value={settings.cursorStyle}
            options={(['block', 'bar', 'underline'] as const).map((value) => ({
              value,
              label: t(`settings.${value}`),
            }))}
            onPick={(cursorStyle) => void patch({ cursorStyle })}
          />
        </Row>
        <Row title={t('settings.cursorBlink')}>
          <input
            type="checkbox"
            aria-label={t('settings.cursorBlink')}
            checked={settings.cursorBlink}
            onChange={(e) => void patch({ cursorBlink: e.target.checked })}
          />
        </Row>
        <HistorySettings key={settings.scrollback} rows={settings.scrollback} />
      </div>
      <div className="prefs-list terminal-words">
        <WordSeparators key={settings.terminalWordSeparator} value={settings.terminalWordSeparator} />
      </div>
    </>
  )
}
