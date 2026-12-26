import { setAsksBefore, useAsksBefore, type ClosePrompt } from '../chrome/close-prompts.js'
import { useI18n } from '../i18n/index.js'

function Ask({ what }: { what: ClosePrompt }) {
  const { t } = useI18n()
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
      <input
        type="checkbox"
        checked={useAsksBefore(what)}
        onChange={(e) => setAsksBefore(what, e.currentTarget.checked)}
      />
      {t(what === 'pinned' ? 'settings.askPinned' : 'settings.askRunning')}
    </label>
  )
}

/** Where to undo "Don't ask again". */
export const ClosePrompts = () => (
  <div style={{ display: 'grid', gap: 8 }}>
    <Ask what="running" />
    <Ask what="pinned" />
  </div>
)
