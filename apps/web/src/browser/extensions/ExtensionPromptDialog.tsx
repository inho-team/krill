import type { ExtensionPrompt } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { ExtensionBridge } from '../../api/client.js'
import { useI18n } from '../../i18n/index.js'
import { useEscape } from '../../theme/useEscape.js'
import '../browser.css'
import { accessLines, needsLogin } from './access.js'
import { ExtensionIcon } from './ExtensionButtons.js'

/** Asks when adding an extension, granting it more permissions, or removing it from the web store. main waits for the answer. */
export function ExtensionPrompts({ api }: { api: ExtensionBridge | undefined }) {
  const [all, setAll] = useState<ExtensionPrompt[]>([])
  useEffect(
    () =>
      api?.onNews((n) => {
        if (n.kind === 'prompt') setAll((now) => [...now, n.prompt])
        if (n.kind === 'promptClosed') setAll((now) => now.filter((p) => p.requestId !== n.requestId))
      }),
    [api],
  )
  const first = all[0]
  if (!api || !first) return null
  return (
    <Prompt
      key={first.requestId}
      of={first}
      onAnswer={(ok) => {
        setAll((now) => now.filter((p) => p !== first))
        void api.act({ do: 'answer', requestId: first.requestId, ok }).catch(() => {})
      }}
    />
  )
}

function Prompt({ of: p, onAnswer }: { of: ExtensionPrompt; onAnswer(ok: boolean): void }) {
  const { t } = useI18n()
  useEscape(() => onAnswer(false))
  const lines = accessLines(p.permissions, p.hostPermissions, t)
  const many = p.extensions
  const title = many
    ? t('extensions.prompt.installMany', { n: many.length })
    : t(`extensions.prompt.${p.kind}`, { name: p.name })
  return (
    <div className="browser-history">
      <div role="alertdialog" aria-modal="true" aria-label={title} className="browser-import extension-prompt">
        <h2>
          <ExtensionIcon src={p.iconDataUrl} size={28} />
          {title}
        </h2>
        {many && (
          <ul className="extension-names">
            {many.map((x, i) => (
              <li key={i}>
                <ExtensionIcon src={x.iconDataUrl} />
                <span className="browser-clip">{x.name}</span>
              </li>
            ))}
          </ul>
        )}
        {p.kind === 'uninstall' ? (
          <p>{t('extensions.prompt.uninstallNote')}</p>
        ) : lines.length ? (
          <>
            <p>
              {t(
                p.kind === 'permissions'
                  ? 'extensions.prompt.more'
                  : many
                    ? 'extensions.prompt.canMany'
                    : 'extensions.prompt.can',
              )}
            </p>
            <ul>
              {lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>{t('extensions.prompt.nothing')}</p>
        )}
        {p.kind !== 'uninstall' && needsLogin(p.permissions) && <p>{t('extensions.unsupported')}</p>}
        {p.kind === 'install' && p.profileLabel && <p>{t('extensions.prompt.profile', { name: p.profileLabel })}</p>}
        <footer>
          <button type="button" autoFocus onClick={() => onAnswer(false)}>
            {t('extensions.prompt.no')}
          </button>
          <button type="button" className="main" onClick={() => onAnswer(true)}>
            {t(`extensions.prompt.${p.kind}Yes`)}
          </button>
        </footer>
      </div>
    </div>
  )
}
