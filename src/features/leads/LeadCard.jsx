import Icon from '../../ui/Icon.jsx';
import { Badge, Button, cx } from '../../ui/primitives.jsx';
import { dateJa, dateTimeJa } from '../../lib/format.js';
import { OutcomeBadge, ReasonTags, boughtPlan, leadMenu, leadName, leadWhen } from './parts.jsx';

/**
 * 新規のお客様 1人。押すと記録を開く。
 * まだ記録していない人には、押すとすぐ記録できるボタンも出す（SalonOne でプランを購入済みなら、押すだけで記録が終わる）
 * @param {(row, outcome?:'contracted'|'lost') => void} [onOpen] 記録できない時（データベースに接続できない）は渡さない
 * @param {(row) => void} [onQuick] SalonOne で購入したプランで「契約できた」と記録する
 */
export default function LeadCard({ row, showStore, onOpen, onQuick, busy }) {
  const rec = row.record;
  const menu = leadMenu(row);
  const plan = boughtPlan(row);
  return (
    <li className={cx('card relative flex flex-col gap-2 p-3.5', onOpen ? 'transition-colors hover:border-line-strong' : '')}>
      {onOpen ? (
        <button type="button" onClick={() => onOpen(row)} aria-label={`${leadName(row)}の記録を${rec ? '見る・直す' : 'つける'}`}
          className="absolute inset-0 rounded-2xl active:bg-ink/[0.04]" />
      ) : null}
      <div className="flex w-full items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-muted num">{leadWhen(row, showStore)}</div>
          <div className="mt-0.5 truncate text-[15px] font-bold text-ink">{leadName(row)}</div>
        </div>
        <OutcomeBadge record={rec} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="brand" icon="route">{row.sourceName || '媒体なし'}</Badge>
        {row.sourceName && row.channelLabel !== row.sourceName ? <span className="text-[11px] text-muted">→ {row.channelLabel}</span> : null}
        {row.staffName ? <Badge tone="neutral" icon="user">{row.staffName}</Badge> : null}
        {row.settled === false ? <Badge tone="warn" icon="clock">会計前</Badge> : null}
      </div>
      {menu ? <div className="text-[13px] text-ink-2"><span className="text-muted">メニュー </span>{menu}</div> : null}
      {row.salonOne.plans.length || row.salonOne.joined ? (
        <div className="text-xs text-ink-2">
          <Icon name="badge-check" size={13} className="mr-1 inline text-brand-600 dark:text-brand-300" />
          SalonOne: {row.salonOne.plans.length ? row.salonOne.plans.map((p) => `${p.name}（${dateJa(p.date, { weekday: false })}）`).join('・') : '入会'}
        </div>
      ) : null}
      {rec ? (
        <div className="mt-auto rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-ink">
          {rec.outcome === 'contracted' ? <>契約: <strong>{rec.plan}</strong></> : (
            <>
              <ReasonTags tags={rec.reasons} />
              {rec.reason ? <span className={cx('line-clamp-2 block whitespace-pre-line', rec.reasons && rec.reasons.length ? 'mt-1 text-ink-2' : '')}>{rec.reason}</span> : null}
            </>
          )}
          <span className="mt-0.5 block text-[11px] text-muted">{rec.updatedBy ? `${rec.updatedBy}・` : ''}{dateTimeJa(rec.updatedAt)}</span>
        </div>
      ) : onOpen ? (
        <div className="relative mt-auto flex gap-2 pt-1">
          {plan ? (
            <Button variant="subtle" icon="circle-check" className="min-w-0 flex-1 !px-2.5" loading={busy} onClick={() => onQuick(row)} title={`「${plan}」で契約できたと記録する`}>
              <span className="truncate">「{plan}」で記録</span>
            </Button>
          ) : (
            <Button icon="circle-check" className="min-w-0 flex-1 !px-2 !text-[13px]" onClick={() => onOpen(row, 'contracted')}>契約できた</Button>
          )}
          {plan ? (
            <Button className="!px-3 !text-[13px]" onClick={() => onOpen(row)}>ほか</Button>
          ) : (
            <Button icon="circle-x" className="min-w-0 flex-1 !px-2 !text-[13px]" onClick={() => onOpen(row, 'lost')}>できなかった</Button>
          )}
        </div>
      ) : null}
    </li>
  );
}
