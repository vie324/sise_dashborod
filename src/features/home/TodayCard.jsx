import Icon from '../../ui/Icon.jsx';
import { Card } from '../../ui/primitives.jsx';
import { useApp } from '../../app/state.jsx';
import { useAttention } from '../shared/attention.js';

/** 今日やること。残っているものだけを出し、押すとその画面の該当する所を開く（無い時は何も出さない） */
export default function TodayCard() {
  const { openScope, thisMonth } = useApp();
  const { items } = useAttention();
  if (!items.length) return null;
  return (
    <Card title="今日やること" icon="list-checks" pad={false} className="mb-4 animate-fade-in" aria-label="今日やること">
      <ul className="divide-y divide-line border-t border-line">
        {items.map((it) => (
          <li key={it.key}>
            <button type="button" onClick={() => openScope(it.to, { month: it.month || thisMonth, storeId: it.storeId || undefined })}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors last:rounded-b-2xl hover:bg-surface-2 active:bg-surface-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#fff4d6] text-[#7a5300] dark:bg-[#fab219]/15 dark:text-[#f9d27a]"><Icon name={it.icon} size={18} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-bold text-ink">{it.title}</span>
                {it.sub ? <span className="line-clamp-2 block text-[11px] leading-relaxed text-ink-2">{it.sub}</span> : null}
              </span>
              {it.count ? <span className="shrink-0 text-[15px] font-bold text-ink num">{it.count}<span className="ml-0.5 text-[11px] font-semibold text-muted">{it.unit}</span></span> : null}
              <Icon name="chevron-right" size={16} className="shrink-0 text-muted" />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
