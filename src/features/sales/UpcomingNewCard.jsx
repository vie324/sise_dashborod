// ============================================================
// 今月これからの新規予約（売上分析）
// ------------------------------------------------------------
// 今日〜月末の SalonOne の予約のうち、新規のお客様の予約を予約経路（来店経由を媒体にまとめたもの）ごとに数える
// （サマリの upcomingNew。api/_lib/salonone/summary.js → shared/metrics.js の upcomingNewReservations）。
// 媒体ごとにこれまでの新規（新規の内訳と同じ数字）も並べ、今月の新規の見込み（キャンセルが無ければ）を出す
// ============================================================
import { Card } from '../../ui/primitives.jsx';
import Icon from '../../ui/Icon.jsx';
import { num } from '../../lib/format.js';
import { newBreakdown } from '../../../shared/newBreakdown.js';

const md = (date) => {
  const [, m, d] = String(date || '').split('-').map(Number);
  return m && d ? `${m}/${d}` : '';
};

/**
 * @param {{ data: Object }} props data = 売上分析のサマリ（upcomingNew は当月だけ。無ければ出さない）
 */
export default function UpcomingNewCard({ data }) {
  const u = data.upcomingNew;
  if (!u) return null;
  const b = newBreakdown(data.store, data.sources);
  const visitedOf = new Map(b.media.map((m) => [m.key, m.visits]));
  const visited = b.total.visits;
  const top = Math.max(1, ...u.channels.map((c) => c.count));
  return (
    <Card title="今月これからの新規予約" icon="calendar-clock"
      subtitle={`${md(u.from)}（今日）〜${md(u.to)} の SalonOne の予約のうち、新規のお客様の分を予約経路（来店経由）ごとに数えています`}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div>
          <div className="text-xs font-semibold text-ink-2">予約</div>
          <div className="text-[28px] font-bold leading-tight text-ink num">{num(u.total)}<span className="ml-0.5 text-base font-semibold">件</span></div>
        </div>
        <div className="pb-1 text-xs text-muted">3経路 <span className="font-semibold text-ink num">{num(u.threeChannels)}件</span></div>
        <div className="pb-1 text-xs text-muted">
          これまでの新規 {num(visited)}名と合わせて、今月の新規は最大 <span className="font-semibold text-ink num">{num(visited + u.total)}名</span>
        </div>
      </div>
      {u.total === 0 ? (
        <p className="mt-3 text-[13px] text-muted">今月これからの新規の予約はまだありません</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {u.channels.map((c) => (
            <li key={c.key} title={`${c.label}: これからの予約 ${c.count}件・これまでの新規 ${visitedOf.get(c.key) || 0}名`}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
                <span className="min-w-0 truncate">
                  <span className="text-ink">{c.label}</span>
                  {c.incentive ? <span className="ml-1.5 rounded bg-brand-50 px-1.5 py-px text-[10px] font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">3経路</span> : null}
                  {c.sources.length ? <span className="ml-1.5 text-[11px] text-muted">{c.sources.map((s) => s.name).join('・')}</span> : null}
                </span>
                <span className="shrink-0 num">
                  <span className="font-semibold text-ink">{num(c.count)}件</span>
                  <span className="ml-1.5 inline-block min-w-[5.5rem] text-right text-[11px] text-muted">これまで {num(visitedOf.get(c.key) || 0)}名</span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
                <div className="h-full rounded-full bg-[var(--chart-gold)]" style={{ width: `${(c.count / top) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
        <Icon name="info" size={13} className="mt-0.5 shrink-0" />
        「予約」の状態のものだけを数えます（キャンセル・無断キャンセル・来店中・会計済みは入りません）。最初の予約をキャンセルして取り直した方も新規に数えます。
        来店の時刻を過ぎた初回の予約は、SalonOne が新規に数えるので「これまでの新規」に入ります。
      </p>
    </Card>
  );
}
