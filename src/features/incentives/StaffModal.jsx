import { useEffect, useRef } from 'react';
import { IconButton, Modal } from '../../ui/primitives.jsx';
import { formatMonthJa } from '../../../shared/dates.js';
import StaffDetail from './StaffDetail.jsx';
import { salesGoal } from './parts.jsx';

/**
 * スタッフ 1人のインセンティブの内訳（モーダル）。一覧の並びのまま、前後の人へ移れる
 * @param {Object} summary /api/salonone summary のレスポンス
 * @param {Array} [rows]   一覧に出ている行（並べ替え・絞り込みの後）。省略時はまとめの並び
 * @param {string|null} openKey 開いている人の key（行そのものではないので、数字が新しくなれば中身も変わる）
 * @param {(key:string|null) => void} onChange
 * @param {Object} [goals] この月の目標（/api/db goals）
 */
export default function StaffModal({ summary, rows, openKey, onChange, goals }) {
  const bodyRef = useRef(null);
  const all = summary ? summary.staff : [];
  const list = rows && rows.some((r) => r.key === openKey) ? rows : all;
  const index = list.findIndex((r) => r.key === openKey);
  const row = index >= 0 ? list[index] : (summary && summary.me && summary.me.key === openKey ? summary.me : null);
  const open = !!openKey && !!row;
  const move = (d) => {
    const next = list[index + d];
    if (!next) return;
    onChange(next.key);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  const moveRef = useRef(move);
  moveRef.current = move;

  // ← → でも前後の人へ
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (e.key === 'ArrowLeft') moveRef.current(-1);
      else if (e.key === 'ArrowRight') moveRef.current(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <Modal open={open} onClose={() => onChange(null)} size="lg" bodyRef={bodyRef}
      title={row ? `${row.name} さんのインセンティブ` : ''}
      subtitle={row ? [index >= 0 && list.length > 1 ? `${index + 1} / ${list.length}` : null, row.storeName, formatMonthJa(summary.month)].filter(Boolean).join('・') : ''}
      headerActions={index >= 0 && list.length > 1 ? (
        <>
          <IconButton icon="chevron-left" label="前の人" size="sm" onClick={() => move(-1)} disabled={index === 0} className="disabled:opacity-30" />
          <IconButton icon="chevron-right" label="次の人" size="sm" onClick={() => move(1)} disabled={index === list.length - 1} className="disabled:opacity-30" />
        </>
      ) : null}>
      {row ? (
        <StaffDetail key={row.key} row={row} summary={summary}
          goal={salesGoal(goals && goals.staff && row.staffId ? goals.staff[row.staffId] : null, row.incentive.items[0])} />
      ) : null}
    </Modal>
  );
}
