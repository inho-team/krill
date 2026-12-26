import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useKept } from '../git/kept.js'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { ConflictBar } from '../git/ConflictBar.js'
import { FilesPanel } from '../git/FilesPanel.js'
import { ReviewTools } from '../git/ReviewBar.js'
import { COMMIT_FIELD, GitPanel } from '../git/GitPanel.js'
import { useGit } from '../git/useGit.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'
import { WorktreePicker } from './WorktreePicker.js'

type Props = {
  store: PitterStore
  kind: 'files' | 'git'
  onBack(): void
  /** 파일이나 diff 탭을 연 뒤(세션 화면으로 간다). */
  onOpened(): void
  /** 등록한 폰은 충돌을 풀지 않는다(편집처럼 폰 앱에서 한다). */
  readOnly: boolean
}

/** 데스크톱의 파일·Git 패널을 폰 전체 화면으로 연다. 기능을 두 벌 만들지 않는다. */
export function PanelScreen({ store, kind, onBack, onOpened, readOnly }: Props) {
  const { t } = useI18n()
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '20px 20px 12px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={onBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>
          {t(kind === 'files' ? 'right.files' : 'mobile.allGit')}
        </h1>
      </div>
      {/* 패널 자체의 여백(10~12)이 있어 양옆은 8만 둔다. */}
      <div
        data-touch
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 8px 12px',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <WorktreePicker store={store}>
          {(ref) =>
            kind === 'files' ? (
              <Files store={store} worktree={ref} onOpened={onOpened} />
            ) : (
              <GitPanel
                client={store.client}
                onCheckout={store.refreshCheckedOutFiles}
                worktree={ref}
                notify={store.notify}
                touch
                conflict={
                  readOnly
                    ? undefined
                    : (at) => <ConflictBar {...at} store={store} worktree={ref} touch onOpened={onOpened} />
                }
                review={(git) => (
                  <ReviewTools
                    store={store}
                    worktree={ref}
                    git={git}
                    touch
                    commitField={COMMIT_FIELD}
                    onOpened={onOpened}
                  />
                )}
                onOpenDiff={(path, source) => {
                  store.openFile(ref, path, source)
                  onOpened()
                }}
              />
            )
          }
        </WorktreePicker>
      </div>
    </div>
  )
}

function Files({ store, worktree, onOpened }: { store: PitterStore; worktree: WorktreeRef; onOpened(): void }) {
  const { settings } = usePitterSettings()
  const [showIgnored] = useKept(store.client, worktree, 'ignored', settings.showGitIgnoredFiles)
  const git = useGit(store.client, worktree, { onError: store.notify })
  return (
    <FilesPanel
      client={store.client}
      worktree={worktree}
      changes={git.status?.changes ?? []}
      showIgnored={showIgnored}
      git={!!git.status}
      notify={store.notify}
      onOpen={(path) => {
        store.openFile(worktree, path)
        onOpened()
      }}
    />
  )
}
