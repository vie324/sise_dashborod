import { useState } from 'react';
import { saveLeadRecords } from '../../lib/hooks.js';
import { Button, Modal, cx } from '../../ui/primitives.jsx';
import { showToast } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { boughtPlan, leadKey, leadName, leadWhen } from './parts.jsx';

/**
 * SalonOne でプランを購入済みの、まだ記録していない人を「契約できた」とまとめて記録する。
 * 開いている間にほかの人が記録した分は変えない
 */
export default function LeadBulk({ open, rows, month, showStore, onClose }) {
  const [off, setOff] = useState(() => new Set()); // 外した人
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picked = rows.filter((r) => !off.has(leadKey(r)));
  const toggle = (k) => setOff((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; });

  const submit = async () => {
    setBusy(true);
    setError('');
    let done = 0;
    let skipped = 0;
    try {
      // 記録は店舗ごとに保存する
      for (const storeId of [...new Set(picked.map((r) => r.storeId))]) {
        const items = picked.filter((r) => r.storeId === storeId).map((r) => ({ rid: r.rid, outcome: 'contracted', plan: boughtPlan(r), menu: r.menus.join('・') }));
        const res = await saveLeadRecords({ month, storeId, items, onlyNew: true });
        done += res.results.length;
        skipped += res.skipped.length;
      }
      showToast(`${done}名を「契約できた」と記録しました${skipped ? `（${skipped}名は、先に記録されていたので変えていません）` : ''}`, 'success');
      onClose();
    } catch (e) {
      setError(`${done ? `${done}名は記録できました。残りを記録できませんでした: ` : ''}${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="SalonOne で購入済みの方を記録" subtitle="「契約できた」と、購入したプランで記録します"
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>やめる</Button>
          <Button variant="primary" icon="save" onClick={submit} loading={busy} disabled={!picked.length}>{picked.length}名を記録</Button>
        </>
      )}>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const k = leadKey(r);
          const on = !off.has(k);
          return (
            <li key={k}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(k)} className="flex w-full items-center gap-3 py-2.5 text-left">
                <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-md border', on ? 'border-brand-600 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-500' : 'border-line-strong bg-surface')}>{on ? <Icon name="check" size={14} /> : null}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-bold text-ink">{leadName(r)}</span>
                  <span className="block text-[11px] text-muted num">{leadWhen(r, showStore)}{r.staffName ? `・${r.staffName}` : ''}</span>
                </span>
                <span className="max-w-[45%] shrink-0 text-right text-xs font-semibold text-ink-2">{boughtPlan(r)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error ? <p role="alert" className="mt-3 flex items-start gap-1.5 text-[13px] font-medium text-[#b42323] dark:text-[#f08a8a]"><Icon name="circle-alert" size={14} className="mt-0.5 shrink-0" />{error}</p> : null}
    </Modal>
  );
}
