import { Badge, cx } from '../../ui/primitives.jsx';
import { dateJa } from '../../lib/format.js';

// ============================================================
// 新規台帳の部品
// ============================================================

/** 行を見分けるキー（別の店舗の受付IDと重ならないように） */
export const leadKey = (row) => `${row.storeId}:${row.rid}`;
export const leadName = (row) => (row.customerName ? `${row.customerName} 様` : row.customerNumber ? `顧客番号 ${row.customerNumber}` : 'お客様');
export const leadMenu = (row) => (row.menus.length ? row.menus.join('・') : (row.record && row.record.menu) || '');
/** 来店の日時と店舗（12月24日(木) 14:00・中央店） */
export const leadWhen = (row, showStore) => [`${dateJa(row.date)}${row.time ? ` ${row.time}` : ''}`, showStore ? row.storeName : null, row.shopName].filter(Boolean).join('・');
/** SalonOne で購入したプラン（最初のもの）。無ければ '' */
export const boughtPlan = (row) => (row.salonOne.plans.length ? row.salonOne.plans[0].name : '');

export function OutcomeBadge({ record }) {
  if (!record) return <Badge tone="warn" icon="circle-dashed">未記録</Badge>;
  return record.outcome === 'contracted'
    ? <Badge tone="good" icon="circle-check">契約</Badge>
    : <Badge tone="bad" icon="circle-x">契約なし</Badge>;
}

/** 契約できなかった理由のタブ（記録・一覧で共通） */
export function ReasonTags({ tags, className = '' }) {
  if (!tags || !tags.length) return null;
  return (
    <span className={cx('flex flex-wrap gap-1', className)}>
      {tags.map((t) => (
        <span key={t} className="rounded-full bg-[#fbe9e9] px-2 py-0.5 text-[11px] font-semibold text-[#9b2525] dark:bg-[#d03b3b]/18 dark:text-[#f3a3a3]">{t}</span>
      ))}
    </span>
  );
}

/** 媒体・担当などの絞り込みの選択肢（人数の多い順） */
export function facets(rows, value) {
  const n = new Map();
  for (const r of rows) {
    const v = value(r);
    if (v) n.set(v, (n.get(v) || 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')).map(([v, count]) => ({ value: v, count }));
}
