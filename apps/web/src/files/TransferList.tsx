import type { Transfer } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from '../theme/icons.js'
import { isDeclined } from '../admin/unlock.js'
import { useFailureText } from './failure.js'
import { sizeText } from './listing.js'

/** Files exchanged with this server. They survive an app restart and resume where they stopped. */
export function TransferList({ store, transfers }: { store: PitterStore; transfers: Transfer[] }) {
  const { t } = useI18n()
  const failure = useFailureText()
  if (!transfers.length) return null
  const attempt = async (run: () => Promise<unknown>) => {
    try {
      await run()
    } catch (e) {
      if (!isDeclined(e)) store.notify(new Error(failure(e)))
    }
    await store.watchTransfers()
  }
  const cancel = (x: Transfer) =>
    attempt(async () => {
      const { leftover } = await store.client.remoteFiles.cancelTransfer(x.id)
      if (leftover) store.notify(new Error(t('rf.leftover', { path: leftover })))
    })
  const act = (x: Transfer, action: 'pause' | 'resume' | 'restart') =>
    attempt(async () => {
      // If the file connection is closed, opens it first. Its prompts must be answered to proceed.
      if (action !== 'pause' && !(await store.openFiles(x.connectionId))) return
      await store.client.remoteFiles.actTransfer(x.id, action)
    })
  const ended = transfers.filter((x) => x.state === 'done')
  return (
    <section className="rf-transfers" aria-label={t('rf.transfers')}>
      <header className="rf-head">
        <div className="rf-title">
          {t('rf.transfers')} <span className="rf-about">{transfers.length}</span>
        </div>
        {!!ended.length && (
          <button
            className="rf-button"
            onClick={() =>
              void attempt(async () => {
                for (const x of ended) await store.client.remoteFiles.cancelTransfer(x.id)
              })
            }
          >
            {t('rf.clearDone')}
          </button>
        )}
      </header>
      <ul>
        {transfers.map((x) => (
          <Line key={x.id} x={x} onAct={(a) => void act(x, a)} onCancel={() => void cancel(x)} />
        ))}
      </ul>
    </section>
  )
}

function Line(p: { x: Transfer; onAct(a: 'pause' | 'resume' | 'restart'): void; onCancel(): void }) {
  const { t } = useI18n()
  const { x } = p
  const name = x.items > 1 ? t('rf.andMore', { name: x.name, n: x.items - 1 }) : x.name
  // Moving only empty files gives no size.
  const ratio =
    x.state === 'done'
      ? 1
      : x.bytes.total
        ? x.bytes.done / x.bytes.total
        : x.files.total
          ? x.files.done / x.files.total
          : 0
  const percent = Math.floor(Math.min(1, ratio) * 100)
  const state = x.failure ? t(`rf.fail.${x.failure}`) : t(`rf.state.${x.state}`)
  const again =
    x.failure === 'source_changed' ? 'restart' : x.state === 'paused' || x.state === 'failed' ? 'resume' : undefined
  return (
    <li className="rf-transfer" data-transfer={x.id} data-state={x.state}>
      <span role="img" aria-label={t(x.direction === 'up' ? 'rf.upload' : 'rf.download')} className="rf-kind">
        {x.direction === 'up' ? <ArrowUpIcon size={14} /> : <ArrowDownIcon size={14} />}
      </span>
      <div className="rf-progress">
        <span className="rf-name" title={`${name} → ${x.to}`}>
          {name} <span className="rf-about">→ {x.to}</span>
        </span>
        <div
          role="progressbar"
          aria-label={name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="rf-bar"
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <span className="rf-about" role={x.failure ? 'alert' : undefined}>
          {state} · {sizeText(x.bytes.done)} / {sizeText(x.bytes.total)}
          {x.files.total > 1 && ` · ${t('rf.fileCount', { done: x.files.done, total: x.files.total })}`}
          {x.skipped > 0 && ` · ${t('rf.skipped', { n: x.skipped })}`}
        </span>
      </div>
      {(x.state === 'running' || x.state === 'waiting') && (
        <button className="rf-button" onClick={() => p.onAct('pause')}>
          {t('rf.pause')}
        </button>
      )}
      {again && (
        <button className="rf-button" onClick={() => p.onAct(again)}>
          {t(again === 'restart' ? 'rf.restart' : 'rf.resume')}
        </button>
      )}
      <button
        className="rf-icon"
        aria-label={`${name} · ${t(x.state === 'done' ? 'rf.clear' : 'rf.cancel')}`}
        title={t(x.state === 'done' ? 'rf.clear' : 'rf.cancel')}
        onClick={p.onCancel}
      >
        <CloseIcon size={13} />
      </button>
    </li>
  )
}
