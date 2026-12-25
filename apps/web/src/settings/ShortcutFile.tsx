import { useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { actionLabel, displayKeys, saveBindings, type Bindings } from './bindings.js'
import { importKeys, exportKeys } from './shortcut-file.js'

export function ShortcutFile({ bindings, cancelRecord }: { bindings: Bindings; cancelRecord: () => void }) {
  const { t } = useI18n()
  const file = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<{ source: Bindings; data: ReturnType<typeof importKeys> }>()
  const [error, setError] = useState('')
  const data = preview?.source === bindings ? preview.data : undefined
  async function read(input: File) {
    setError('')
    setPreview(undefined)
    try {
      if (input.size > 262144) throw Error()
      const platform = navigator.platform.startsWith('Mac')
        ? 'darwin'
        : navigator.platform.startsWith('Win')
          ? 'win32'
          : 'linux'
      setPreview({ source: bindings, data: importKeys(await input.text(), bindings, platform) })
    } catch {
      setError(t('settings.keyInvalidFile'))
    }
  }
  return (
    <div className="quick-editor">
      <div className="cleanup-actions">
        <input
          ref={file}
          hidden
          type="file"
          accept=".json,application/json"
          aria-label={t('settings.keyImport')}
          onChange={(e) => {
            const input = e.target.files?.[0]
            e.target.value = ''
            if (input) void read(input)
          }}
        />
        <button
          onClick={() => {
            cancelRecord()
            file.current?.click()
          }}
        >
          {t('settings.keyImport')}
        </button>
        <a
          style={{ color: 'inherit' }}
          href={'data:application/json;charset=utf-8,' + encodeURIComponent(exportKeys(bindings))}
          download="pitter-keybindings.json"
        >
          {t('settings.keyExport')}
        </a>
      </div>
      {error && <div role="alert">{error}</div>}
      {data && (
        <section style={{ overflowWrap: 'anywhere' }}>
          <strong>{t('settings.keyPreview', { count: data.changes.length })}</strong>
          {data.changes.map((k) => (
            <div key={k}>
              {actionLabel(k, t)} · {displayKeys(bindings[k]) || t('settings.keyUnset')} →{' '}
              {displayKeys(data.next[k]) || t('settings.keyUnset')}
            </div>
          ))}
          {!!data.skipped.length && (
            <details>
              <summary>{t('settings.keySkipped', { count: data.skipped.length })}</summary>
              {data.skipped.join(', ')}
            </details>
          )}
          {data.conflicts.map((k, i) => (
            <div role="alert" key={i}>
              {t('settings.conflict', { action: actionLabel(k, t) })}
            </div>
          ))}
          <div className="cleanup-actions">
            <button
              disabled={!data.changes.length || !!data.conflicts.length}
              onClick={() => {
                try {
                  saveBindings(data.next)
                  setPreview(undefined)
                  setError('')
                } catch {
                  setError(t('settings.keyError'))
                }
              }}
            >
              {t('settings.keyApply')}
            </button>
            <button
              onClick={() => {
                setPreview(undefined)
                setError('')
              }}
            >
              {t('add.cancel')}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
