import { useState } from 'react'
import { ProjectIcon, projectSymbols, type ProjectValues } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { ProjectMark } from '../chrome/ProjectMark.js'

async function upload(file: File) {
  if (file.size > 256 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error()
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 96
    const scale = Math.min(96 / image.width, 96 / image.height)
    const w = image.width * scale,
      h = image.height * scale
    const context = canvas.getContext('2d')
    if (!context) throw new Error()
    context.drawImage(image, (96 - w) / 2, (96 - h) / 2, w, h)
    return ProjectIcon.parse({
      type: 'image',
      source: 'upload',
      src: canvas.toDataURL('image/png'),
      label: file.name.trim().slice(0, 80).trim() || 'icon',
    })
  } finally {
    image.close()
  }
}

export function ProjectAppearance({
  values,
  busy,
  change,
}: {
  values: ProjectValues
  busy: boolean
  change: (v: Partial<ProjectValues>) => Promise<void>
}) {
  const { t } = useI18n()
  const [open, toggle] = useState(false)
  const [icon, set] = useState(values.repoIcon ?? null)
  const [input, write] = useState('')
  const [loading, wait] = useState(false)
  const [error, fail] = useState(false)
  const [saved, report] = useState(false)
  const dirty = JSON.stringify(icon) !== JSON.stringify(values.repoIcon ?? null)
  function pick(next: ProjectIcon | null) {
    set(next)
    fail(false)
    report(false)
  }
  async function select(file: File) {
    wait(true)
    try {
      pick(await upload(file))
    } catch {
      fail(true)
      report(false)
    } finally {
      wait(false)
    }
  }
  const candidate = ProjectIcon.safeParse({ type: 'letters', text: input.trim().normalize('NFC') })
  const emoji = ProjectIcon.safeParse({ type: 'emoji', emoji: input.trim() })
  return (
    <section
      className="quick-editor hook-editor project-appearance"
      data-setting="repoIcon"
      aria-label={t('settings.repoIcon')}
    >
      <fieldset disabled={busy || loading}>
        <div className="mark-line">
          <ProjectMark icon={icon} name={values.displayName} color={values.badgeColor} size={34} />
          <button aria-expanded={open} onClick={() => toggle(!open)}>
            {t('settings.repoIcon')}
          </button>
          {saved && <small role="status">{t('settings.iconSaved')}</small>}
        </div>
        {open && (
          <>
            <div className="mark-line">
              {['#737373', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#8b5cf6', '#ec4899'].map((color) => (
                <button
                  key={color}
                  aria-label={t('settings.badgeColor') + ' ' + color}
                  aria-pressed={values.badgeColor === color}
                  onClick={() => void change({ badgeColor: color })}
                >
                  <span style={{ background: color }} />
                </button>
              ))}
            </div>
            <div className="mark-line mark-grid">
              {projectSymbols
                .filter((n) => n !== 'House')
                .map((name) => (
                  <button
                    key={name}
                    aria-label={name}
                    title={name}
                    aria-pressed={icon?.type === 'lucide' && icon.name === name}
                    onClick={() => pick({ type: 'lucide', name })}
                  >
                    <ProjectMark name={name} icon={{ type: 'lucide', name }} color={values.badgeColor} size={24} />
                  </button>
                ))}
            </div>
            <div className="mark-line">
              <input
                maxLength={32}
                aria-label={t('settings.markText')}
                placeholder={t('settings.markText')}
                value={input}
                onChange={(e) => write(e.target.value)}
              />
              <button disabled={!candidate.success} onClick={() => candidate.success && pick(candidate.data)}>
                {t('settings.markLetters')}
              </button>
              <button
                disabled={!emoji.success || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(input)}
                onClick={() => emoji.success && pick(emoji.data)}
              >
                {t('settings.markEmoji')}
              </button>
            </div>
            <label className="mark-file">
              {t('settings.markImage')}
              <input
                type="file"
                accept="image/png,image/webp,image/jpeg"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void select(file)
                }}
              />
            </label>
            {error && <small role="alert">{t('settings.iconError')}</small>}
            <div className="mark-line">
              <button
                disabled={!dirty || error}
                onClick={async () => {
                  await change({ repoIcon: icon })
                  report(true)
                }}
              >
                {t('settings.saveIcon')}
              </button>
              <button onClick={() => pick(null)}>{t('settings.resetIcon')}</button>
              {dirty && <button onClick={() => pick(values.repoIcon ?? null)}>{t('settings.undoIcon')}</button>}
            </div>
          </>
        )}
      </fieldset>
    </section>
  )
}
