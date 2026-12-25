import { useState } from 'react';
import { Button, Modal, Field, Textarea, Badge, cx } from '../../ui/primitives.jsx';
import NumberInput from '../../ui/number.jsx';
import { Meter, StatusPill } from '../../ui/stats.jsx';
import { showToast } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { currentAccess, isAdminLike, isManagerOrAbove } from '../../lib/access.js';
import { yen, yenShort, num, pct } from '../../lib/format.js';
import { forecastMonthEnd } from '../../../shared/metrics.js';
import { INCENTIVE_RULES } from '../../../shared/incentive-rules.js';

// ============================================================
// 目標の画面で共通の部品（単月・3ヶ月）
// ============================================================

/** 目標の項目（入力欄・まとめて入力・参考の数字で共通）。label の後ろに付く単位は unit */
export const GOAL_FIELDS = {
  consumedSales: { key: 'consumedSales', label: '施術消化売上', unit: '円', format: yen, short: yenShort },
  depositSales: { key: 'depositSales', label: '入金売上', unit: '円', format: yen, short: yenShort },
  newVisits: { key: 'newVisits', label: '新規来店（3経路）', unit: '名', format: (v) => `${num(v)}名`, short: (v) => `${num(v)}名` },
  contractRatePct: { key: 'contractRatePct', label: '契約率（3経路）', unit: '%', decimal: true, format: (v) => pct(v), short: (v) => pct(v) },
  memberCount: { key: 'memberCount', label: '会員数', unit: '名', format: (v) => `${num(v)}名`, short: (v) => `${num(v)}名` },
};
export const STORE_FIELDS = ['consumedSales', 'depositSales', 'newVisits', 'contractRatePct', 'memberCount'].map((k) => GOAL_FIELDS[k]);
export const STAFF_FIELDS = ['consumedSales', 'depositSales'].map((k) => GOAL_FIELDS[k]);

export const NO_GOALS = { stores: {}, staff: {} };

/** 店舗・スタッフの目標を設定できるか（サーバーの判定と同じ。店長は自分の店舗とそのスタッフ） */
export const canEditStore = (sid) => isAdminLike() || (isManagerOrAbove() && !!currentAccess && currentAccess.storeIds.includes(sid));
export const canEditStaff = (row) => !!row.staffId && (isManagerOrAbove() || (!!currentAccess && row.staffId === currentAccess.staffId));

/** 未設定の目標がある時の案内（前の期間のコピー・まとめて入力へ） */
export function UnsetNotice({ stores, staff, period, copyLabel, copying, onCopy, onBulk, disabled }) {
  if (!stores && !staff) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl border border-line bg-surface px-4 py-3 shadow-card">
      <span className="flex min-w-0 flex-1 basis-56 items-center gap-2.5 text-[13px] text-ink">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"><Icon name="target" size={18} /></span>
        <span><strong>{period}の目標が未設定</strong><br /><span className="text-xs text-ink-2">{[stores ? `店舗 ${stores}` : null, staff ? `スタッフ ${staff}名` : null].filter(Boolean).join('・')}</span></span>
      </span>
      <span className="flex flex-wrap gap-2">
        <Button size="sm" className="!h-9" icon="copy" onClick={onCopy} loading={copying} disabled={disabled}>{copyLabel}</Button>
        <Button size="sm" className="!h-9" variant="primary" icon="table-2" onClick={onBulk} disabled={disabled}>まとめて入力</Button>
      </span>
    </div>
  );
}

/** コピーの結果を知らせる */
export async function copyGoals(run, from) {
  try {
    const r = await run();
    showToast(r.copied > 0 ? `${from}の目標を ${r.copied}件コピーしました` : `コピーできる${from}の目標はありませんでした`, r.copied > 0 ? 'success' : 'info');
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// ------------------------------------------------------------
// 進み具合の判定
// ------------------------------------------------------------
// kind: 'cumulative' = 期間内に積み上がる数字（売上・新規数）→ ペースで判定
//       'level'      = その時点の水準（契約率・会員数）→ 目標との差で判定
// progress は単月なら月の日数、3ヶ月なら 3ヶ月分の日数で数える
export function judge(actual, target, progress, timing, kind, gapLabel) {
  if (!target) return { status: 'none' };
  if (timing === 'future') return { status: 'pending', label: 'これから' };
  // 実績がわからない（会員数の記録が無い月など）時は 0 として未達にしない
  if (actual == null) return { status: 'pending', label: 'データなし' };
  if (actual >= target) return { status: 'achieved' };
  if (timing === 'past') return { status: 'unmet', label: '未達' };
  if (kind === 'level') return { status: 'behind', label: gapLabel ? `あと${gapLabel(target - actual)}` : 'もう少し' };
  const forecast = forecastMonthEnd(actual, progress.elapsed, progress.total);
  if (forecast >= target) return { status: 'onTrack' };
  if (forecast >= target * 0.9) return { status: 'close' };
  return { status: 'behind' };
}

const toneOf = (status) => (status === 'achieved' ? 'good' : status === 'behind' || status === 'unmet' ? 'warn' : 'brand');

export function GoalRow({ label, actual, target, format, progress, timing, perDayUnit, kind = 'cumulative', gapLabel }) {
  const st = judge(actual, target, progress, timing, kind, gapLabel);
  const remainingDays = progress.remaining;
  const gap = target ? target - actual : null;
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[13px] font-semibold text-ink">{label}</span>
        <span className="text-[13px] text-ink-2">
          <span className="text-base font-bold text-ink num">{timing === 'future' || actual == null ? '—' : format(actual)}</span>
          {target ? <span className="num"> / {format(target)}</span> : <span className="text-muted"> / 目標未設定</span>}
        </span>
      </div>
      {target ? (
        <>
          <Meter className="mt-2" value={timing === 'future' || actual == null ? 0 : actual} max={target}
            marker={timing === 'current' && kind === 'cumulative' ? target * progress.ratio : null}
            tone={toneOf(st.status)} label={`${label}の達成率`} />
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
            <StatusPill {...st} />
            {timing === 'current' && kind === 'cumulative' && gap > 0 && perDayUnit ? (
              <span>残り{remainingDays}日・1日あたり <span className="font-semibold text-ink num">{perDayUnit(Math.ceil(gap / Math.max(1, remainingDays)))}</span></span>
            ) : timing !== 'future' && actual != null ? <span className="num">達成率 {pct((actual / target) * 100, 0)}</span> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

const MINI_ICON = { achieved: 'circle-check', onTrack: 'trending-up', close: 'flag', behind: 'triangle-alert', unmet: 'circle-x', pending: 'clock' };
const MINI_TONE = {
  achieved: 'text-[var(--text-good)]', onTrack: 'text-brand-600 dark:text-brand-300', close: 'text-gold-600 dark:text-gold-300',
  behind: 'text-[#8a5d00] dark:text-[#f9d27a]', unmet: 'text-[var(--text-bad)]', pending: 'text-muted',
};
const MINI_LABEL = { achieved: '達成', onTrack: '順調', close: 'あと少し', behind: '要ペースアップ', unmet: '未達', pending: 'これから' };

/** 小さい 1項目（店舗のカードの中に 2列で並べる） */
export function GoalMini({ label, actual, target, format, progress, timing, kind = 'cumulative', gapLabel }) {
  if (!target) return null;
  const st = judge(actual, target, progress, timing, kind, gapLabel);
  const text = st.label || MINI_LABEL[st.status];
  const hideActual = timing === 'future' || actual == null;
  return (
    <div className="min-w-0">
      <div className="truncate text-[11px] font-semibold text-ink-2">{label}</div>
      <div className="whitespace-nowrap text-xs text-ink-2 num">
        <span className="text-[15px] font-bold text-ink">{hideActual ? '—' : format(actual)}</span> / {format(target)}
      </div>
      <Meter className="mt-1" height={5} value={hideActual ? 0 : actual} max={target}
        marker={timing === 'current' && kind === 'cumulative' ? target * progress.ratio : null} tone={toneOf(st.status)} label={`${label}の達成率`} />
      <div className={cx('mt-1 flex items-center gap-1 text-[11px] font-semibold', MINI_TONE[st.status])}>
        <Icon name={MINI_ICON[st.status]} size={12} strokeWidth={2.2} className="shrink-0" />
        <span className="truncate">{text}{kind === 'cumulative' && !hideActual ? <span className="font-normal text-ink-2 num"> ・{pct((actual / target) * 100, 0)}</span> : null}</span>
      </div>
    </div>
  );
}

/** 見出し（件数と、右に操作） */
export function GoalHeading({ icon, title, count, children }) {
  return (
    <div className="mb-2 mt-2 flex min-h-[32px] flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
        <Icon name={icon} size={16} className="text-muted" />{title}
        {count ? <span className="text-xs font-medium text-muted num">{count}</span> : null}
      </h2>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

// ------------------------------------------------------------
// 編集モーダル（period: 'month' = 単月 / 'quarter' = 3ヶ月）
// ------------------------------------------------------------
/** 参考の数字（押すとその値を入れる） */
function References({ field, refs, onPick }) {
  const items = (refs || []).map((r) => ({ label: r.label, value: r.values ? r.values[field.key] : null })).filter((r) => r.value > 0);
  if (!items.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {items.map((r) => (
        <button key={r.label} type="button" onClick={() => onPick(String(r.value))} title="押すとこの数字を入れます"
          className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-surface-3 px-2 text-[11px] text-ink-2 hover:text-ink">
          {r.label} <span className="font-semibold text-ink num">{field.format(r.value)}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * 保存・閉じる・入力途中の確認・Ctrl+Enter をまとめた枠
 * @param {Object} initial 開いた時の値（すべて文字列）
 */
function GoalForm({ onClose, title, subtitle, initial, onSave, children }) {
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dirty = Object.keys(initial).some((k) => (form[k] || '') !== (initial[k] || ''));
  const set = (key, value) => { setForm((f) => ({ ...f, [key]: value })); setError(''); };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave(form);
      showToast('目標を保存しました', 'success');
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={title} subtitle={subtitle} dirty={dirty}
      footer={<><Button variant="ghost" onClick={onClose} disabled={busy}>やめる</Button><Button variant="primary" icon="save" onClick={save} loading={busy}>保存</Button></>}>
      <div onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) { e.preventDefault(); save(); } }}>
        {children(form, set)}
        {error ? <p role="alert" className="mt-3 flex items-start gap-1.5 text-[13px] font-medium text-[#b42323] dark:text-[#f08a8a]"><Icon name="circle-alert" size={14} className="mt-0.5 shrink-0" />{error}</p> : null}
      </div>
    </Modal>
  );
}

const initialOf = (goal, fields) => ({
  ...Object.fromEntries(fields.map((f) => [f.key, goal && goal[f.key] ? String(goal[f.key]) : ''])),
  memo: (goal && goal.memo) || '',
});

/** 3ヶ月の目標の項目名（合計か、通算か、期末か） */
const QUARTER_LABEL = {
  consumedSales: '施術消化売上（3ヶ月の合計）', depositSales: '入金売上（3ヶ月の合計）', newVisits: '新規来店・3経路（3ヶ月の合計）',
  contractRatePct: '契約率・3経路（3ヶ月の通算）', memberCount: '会員数（期末）',
};
const EXAMPLE = {
  month: { consumedSales: '4,000,000', depositSales: '5,000,000', newVisits: '30', contractRatePct: '60', memberCount: '150' },
  quarter: { consumedSales: '12,000,000', depositSales: '15,000,000', newVisits: '90', contractRatePct: '60', memberCount: '150' },
};
const STAFF_EXAMPLE = { month: { consumedSales: '808,000', depositSales: '1,000,000' }, quarter: { consumedSales: '2,424,000', depositSales: '3,000,000' } };

function GoalField({ field, form, set, period, example, refs, hint, className }) {
  const id = `goal-${field.key}`;
  const n = Number(form[field.key] || 0);
  // 3ヶ月の合計は月あたりの目安も出す
  const perMonth = period === 'quarter' && n > 0 && ['consumedSales', 'depositSales', 'newVisits'].includes(field.key)
    ? `月あたり ${field.key === 'newVisits' ? `${num(n / 3, 1)}名` : yen(n / 3)}` : null;
  return (
    <Field label={`${period === 'quarter' ? QUARTER_LABEL[field.key] : field.label}・${field.unit}`} htmlFor={id} className={className}>
      <NumberInput id={id} decimal={field.decimal} value={form[field.key]} onChange={(v) => set(field.key, v)} placeholder={`例: ${example[field.key]}`} />
      {perMonth || hint ? <p className="mt-1 text-xs text-muted num">{perMonth || hint}</p> : null}
      <References field={field} refs={refs} onPick={(v) => set(field.key, v)} />
    </Field>
  );
}

/**
 * @param {Array<{ label:string, values:Object }>} [refs] 参考の数字（前月の実績・前月の目標）
 */
export function StoreGoalModal({ open, onClose, store, goal, periodLabel, period = 'month', refs, onSave }) {
  if (!open || !store) return null;
  return (
    <GoalForm key={store.storeId} onClose={onClose} title={`${store.name} の目標`} subtitle={periodLabel} initial={initialOf(goal, STORE_FIELDS)} onSave={onSave}>
      {(form, set) => (
        <div className="grid gap-4 sm:grid-cols-2">
          {STORE_FIELDS.map((f) => (
            <GoalField key={f.key} field={f} form={form} set={set} period={period} example={EXAMPLE[period]} refs={refs}
              hint={f.key === 'consumedSales' ? '空欄にすると目標なし' : f.key === 'depositSales' ? '回数券・サブスクの販売を含む入金の合計' : null} />
          ))}
          <Field label="メモ" htmlFor="goal-memo" className="sm:col-span-2"><Textarea id="goal-memo" value={form.memo} onChange={(e) => set('memo', e.target.value)} maxLength={200} placeholder="重点施策など" /></Field>
        </div>
      )}
    </GoalForm>
  );
}

export function StaffGoalModal({ open, onClose, row, goal, periodLabel, period = 'month', refs, onSave }) {
  if (!open || !row) return null;
  const quarter = period === 'quarter';
  const months = quarter ? 3 : 1;
  const { metric, tiers } = salesRuleOf(row);
  const bySales = metric === 'consumedSales';
  return (
    <GoalForm key={row.key} onClose={onClose} title={`${row.name} さんの目標`} subtitle={[periodLabel, row.storeName].filter(Boolean).join('・')} initial={initialOf(goal, STAFF_FIELDS)} onSave={onSave}>
      {(form, set) => (
        <>
          <p className="mb-2 text-xs font-semibold text-ink-2">インセンティブのランクから選ぶ（{bySales ? '施術消化売上' : '入金売上'}{quarter ? '・毎月そのランク × 3ヶ月' : ''}）</p>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {tiers.map((t) => {
              const v = String(t.min * months);
              return (
                <button key={t.min} type="button" aria-pressed={v === form[metric]} onClick={() => set(metric, v)}
                  className={cx('rounded-xl border px-3 py-2 text-left transition-colors',
                    v === form[metric] ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-line hover:bg-surface-2')}>
                  <div className="text-sm font-bold text-ink num">{yenShort(t.min * months)}</div>
                  <div className="text-[11px] text-ink-2">
                    {quarter ? `月${yenShort(t.min)} ・ ` : ''}{yen(t.amount)}{quarter ? '/月' : ''}{bySales ? ` ・ ${Math.ceil(t.min / INCENTIVE_RULES.unitPrice)}回${quarter ? '/月' : ''}` : ''}
                  </div>
                </button>
              );
            })}
          </div>
          <GoalField field={GOAL_FIELDS.consumedSales} form={form} set={set} period={period} example={STAFF_EXAMPLE[period]} refs={refs} hint="自由に入力することもできます。空欄にすると目標なし" />
          <GoalField field={GOAL_FIELDS.depositSales} form={form} set={set} period={period} example={STAFF_EXAMPLE[period]} refs={refs} hint="回数券・サブスクの販売を含む入金の合計" className="mt-4" />
          <Field label="メモ" htmlFor="goal-memo" className="mt-4"><Textarea id="goal-memo" value={form.memo} onChange={(e) => set('memo', e.target.value)} maxLength={200} placeholder="意識すること・取り組みなど" /></Field>
        </>
      )}
    </GoalForm>
  );
}

/** そのスタッフの売上インセンティブの指標と段階（所属店舗の設定。入金売上で判定する店舗もある） */
export function salesRuleOf(row) {
  const item = row && row.incentive ? row.incentive.items.find((i) => i.key === 'sales') : null;
  return { metric: (item && item.metric) || 'consumedSales', tiers: (item && item.tiers) || INCENTIVE_RULES.sales.tiers };
}

/** 目標どおりなら届くインセンティブのランク。3ヶ月の目標は月あたりで判定する */
export function tierOf(goal, row, months = 1) {
  const { metric, tiers } = salesRuleOf(row);
  const target = Number((goal && goal[metric]) || 0);
  return target ? tiers.filter((t) => target / months >= t.min).pop() || null : null;
}

export function UnlinkedBadge({ row }) {
  return !row.linked ? <Badge tone="warn">未連携</Badge> : null;
}
