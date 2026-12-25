import { Badge, Banner, Button, Modal } from '../../ui/primitives.jsx';
import { dateJa, dateTimeJa, num } from '../../lib/format.js';
import { isSalonOneCashEntry } from '../../../shared/cashbook.js';
import { CASH_TYPE_LABEL, PAYMENT_LABEL, TYPE_LABEL } from './constants.js';
import { SignedAmount } from './parts.jsx';

/** 記録の中身（締め済みの日・SalonOne から取り込んだ記録など、書き換えられないもの） */
export default function EntryDetail({ entry, closed, storeName, onClose, onCopy, onDelete, onReconcile }) {
  if (!entry) return null;
  const fromSalonOne = isSalonOneCashEntry(entry);
  const rows = [
    ['日付', dateJa(entry.date)],
    ['店舗', storeName(entry.store)],
    ['摘要', entry.description],
    ['お客様', entry.customerName],
    ['施術回数', entry.type === 'income' && Number(entry.treatmentCount) > 0 ? `${num(entry.treatmentCount)}回` : ''],
    ['支払い', entry.paymentMethod === 'CASH' ? `現金（${CASH_TYPE_LABEL[entry.cashType || 'register'] || entry.cashType}）` : PAYMENT_LABEL[entry.paymentMethod] || entry.paymentMethod],
    ['備考', entry.notes],
    ['記録', [entry.recorder, entry.createdAt ? dateTimeJa(entry.createdAt) : ''].filter(Boolean).join('・')],
    ['最後の変更', entry.updatedBy && entry.updatedAt && entry.updatedAt !== entry.createdAt ? `${entry.updatedBy}・${dateTimeJa(entry.updatedAt)}` : ''],
  ].filter(([, v]) => v);
  return (
    <Modal open onClose={onClose} size="sm" title={entry.category || '記録'} subtitle={TYPE_LABEL[entry.type]}
      footer={(
        <div className="flex w-full items-center justify-between gap-2">
          {closed ? <span /> : <Button variant="ghost" icon="trash-2" className="!px-2.5" onClick={() => onDelete(entry)}>削除</Button>}
          {fromSalonOne
            ? <Button icon="git-compare-arrows" onClick={onReconcile}>SalonOne と突き合わせる</Button>
            : <Button icon="copy" onClick={() => onCopy(entry)}>複製して記帳</Button>}
        </div>
      )}>
      <p className="text-center"><SignedAmount type={entry.type} amount={entry.amount} className="text-[28px]" /></p>
      <div className="mt-2 flex justify-center gap-1.5">
        {closed ? <Badge tone="good" icon="lock">締め済みの日</Badge> : null}
        {fromSalonOne ? <Badge tone="brand" icon="plug">SalonOne から取り込み</Badge> : null}
      </div>
      <dl className="mt-4 divide-y divide-line text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-3 py-2"><dt className="w-20 shrink-0 text-muted">{k}</dt><dd className="min-w-0 flex-1 break-words text-ink">{v}</dd></div>
        ))}
      </dl>
      {fromSalonOne && !closed ? <Banner tone="info" className="mt-3">金額は SalonOne の現金売上に合わせています。違っている時は、SalonOne突合 から取り込み直してください。</Banner> : null}
      {closed && !fromSalonOne ? <p className="mt-3 text-xs leading-relaxed text-muted">締め済みの日の記録は、編集・削除できません。</p> : null}
    </Modal>
  );
}
