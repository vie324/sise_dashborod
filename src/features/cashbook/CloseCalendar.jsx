import Icon from '../../ui/Icon.jsx';
import { Card, cx } from '../../ui/primitives.jsx';
import { dateJa, yen, yenShort } from '../../lib/format.js';
import { daysInMonth, formatMonthJa, weekdayOf } from '../../../shared/dates.js';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

const STATE = {
  closed: { label: '締め済み', icon: 'lock', cls: 'border-brand-200 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10', tone: 'text-brand-700 dark:text-brand-200' },
  missed: { label: '締め忘れ', icon: 'triangle-alert', cls: 'border-[#f1d79a] bg-[#fff8e1] dark:border-[#fab219]/40 dark:bg-[#fab219]/10', tone: 'text-[#8a5d00] dark:text-[#f9d27a]' },
};

/**
 * 1ヶ月の締めの様子（1店舗）。日を押すと、締めた内容・その日の締め・その日の記録を開く
 * @param {Map<string,{income:number, expense:number, count:number}>} days 日ごとの入出金
 * @param {(date:string) => 'closed'|'missed'|null} stateOf
 */
export default function CloseCalendar({ month, today, days, stateOf, onPick, className = '' }) {
  const total = daysInMonth(month);
  const lead = weekdayOf(`${month}-01`);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  return (
    <Card title={`${formatMonthJa(month)}の締め`} icon="calendar-check" className={className}
      actions={(
        <span className="flex gap-3 text-[11px] text-ink-2">
          {Object.values(STATE).map((s) => <span key={s.label} className="inline-flex items-center gap-1"><Icon name={s.icon} size={12} className={s.tone} />{s.label}</span>)}
        </span>
      )}>
      <div className="-mx-1 grid grid-cols-7 gap-1 sm:mx-0">
        {WEEKDAYS.map((w) => <span key={w} className="pb-0.5 text-center text-[11px] font-semibold text-muted" aria-hidden="true">{w}</span>)}
        {cells.map((date, i) => {
          if (!date) return <span key={`x${i}`} aria-hidden="true" />;
          const d = days.get(date);
          const st = STATE[stateOf(date)];
          const isToday = date === today;
          return (
            <button key={date} type="button" disabled={date > today && !d} onClick={() => onPick(date)} aria-current={isToday ? 'date' : undefined}
              aria-label={[dateJa(date), st ? st.label : '', d && d.income ? `入金 ${yen(d.income)}` : '', d && d.expense ? `出金 ${yen(d.expense)}` : '', d ? '' : '記録なし'].filter(Boolean).join('、')}
              className={cx('flex min-h-[54px] min-w-0 flex-col rounded-lg border p-[3px] text-left transition-colors disabled:opacity-40 sm:min-h-[60px] sm:p-1.5',
                st ? st.cls : 'border-line enabled:hover:bg-surface-2', isToday ? 'ring-2 ring-brand-500' : '')}>
              <span className="flex items-center justify-between gap-0.5 px-px">
                <span className={cx('text-xs num', d || isToday ? 'font-bold text-ink' : 'text-muted')}>{Number(date.slice(8))}</span>
                {st ? <Icon name={st.icon} size={11} className={st.tone} strokeWidth={2.4} /> : null}
              </span>
              {d ? (
                <span className="mt-auto w-full whitespace-nowrap text-right text-[10px] font-semibold leading-[1.25] tracking-[-0.05em] num sm:tracking-normal">
                  {d.income ? <span className="block text-[var(--text-good)]">+{yenShort(d.income)}</span> : null}
                  {d.expense ? <span className="block text-[var(--text-bad)]">−{yenShort(d.expense)}</span> : null}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </Card>
  );
}
