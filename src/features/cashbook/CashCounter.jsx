import { useRef, useState } from 'react';
import Icon from '../../ui/Icon.jsx';
import { Badge, Button, cx } from '../../ui/primitives.jsx';
import NumberInput from '../../ui/number.jsx';
import { yen } from '../../lib/format.js';
import { DENOMINATIONS } from './constants.js';

// ============================================================
// 数えた現金の入力（レジ金チェック・日次締め）
//   CashField   … 金額の欄。計算上の残高と、その差をその場で見せる
//   CashCounter … 金種ごとの枚数から合計を出す（電卓がいらないように）
// ============================================================

export const parseYen = (v) => {
  if (v === '' || v == null) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

/** 枚数 → 合計（円） */
export const countTotal = (counts) => DENOMINATIONS.reduce((sum, d) => sum + d * (parseInt(counts[d], 10) || 0), 0);

/** 実際 − 計算上 の表示（一致 / 多い / 少ない を文字とアイコンで） */
export function DiffBadge({ diff }) {
  if (diff == null) return null;
  if (diff === 0) return <Badge tone="good" icon="circle-check">ぴったり</Badge>;
  return diff > 0
    ? <Badge tone="warn" icon="arrow-up">{yen(diff)} 多い</Badge>
    : <Badge tone="bad" icon="arrow-down">{yen(-diff)} 少ない</Badge>;
}

function CashCounter({ counts, onChange, label }) {
  const refs = useRef([]);
  return (
    <div role="group" aria-label={`${label}を金種で数える`} className="mt-2 animate-fade-in rounded-xl border border-line bg-surface-2 p-2.5">
      <div className="grid grid-cols-3 gap-2">
        {DENOMINATIONS.map((d, i) => (
          <label key={d} className="block">
            <span className="mb-0.5 block text-right text-[11px] font-semibold text-ink-2 num">{d >= 10000 ? '1万' : d.toLocaleString('ja-JP')}円</span>
            <span className="relative block">
              <NumberInput value={counts[d] || ''} onChange={(v) => onChange({ ...counts, [d]: v })} placeholder="0" aria-label={`${d.toLocaleString('ja-JP')}円の枚数`}
                inputRef={(el) => { refs.current[i] = el; }} className="!py-1.5 !pl-2 !pr-6 text-right font-semibold"
                {...(i === 0 ? { autoFocus: true } : {})} enterKeyHint={i === DENOMINATIONS.length - 1 ? 'done' : 'next'}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); const next = refs.current[i + 1]; if (next) next.focus(); else e.currentTarget.blur(); } }} />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted">枚</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-2 flex items-baseline justify-between border-t border-line pt-2 text-xs font-semibold text-ink-2">合計<span className="text-base font-bold text-ink num">{yen(countTotal(counts))}</span></p>
    </div>
  );
}

/**
 * 数えた金額の欄
 * @param {number|null} theory 計算上の残高（まだ分からない時は null）
 * @param {boolean} [counter]  金種で数えられるようにする
 */
export function CashField({ id, label, icon, note, value, onChange, theory, counter = false, disabled = false, autoFocus = false }) {
  const [counts, setCounts] = useState(null); // null: 金種の欄を閉じている
  const v = parseYen(value);
  const diff = v != null && theory != null ? v - theory : null;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          {icon ? <Icon name={icon} size={15} className="self-center text-muted" /> : null}{label}{note ? <span className="text-[11px] font-normal text-muted">{note}</span> : null}
        </label>
        <span className="whitespace-nowrap text-xs text-muted">計算上 <b className="text-[13px] font-bold text-ink-2 num">{theory != null ? yen(theory) : '—'}</b></span>
      </div>
      <div className="flex gap-2">
        <span className="relative block min-w-0 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-muted">¥</span>
          <NumberInput id={id} value={value} onChange={(d) => { setCounts(null); onChange(d); }} placeholder="数えた金額" disabled={disabled} className="!pl-8 text-right !text-lg font-bold placeholder:text-sm placeholder:font-normal"
            {...(autoFocus ? { 'data-autofocus': true } : {})} />
        </span>
        <Button size="sm" variant="subtle" className="h-auto shrink-0" disabled={disabled || theory == null || theory < 0 || v === theory} onClick={() => { setCounts(null); onChange(String(theory)); }}>計算と同じ</Button>
      </div>
      {counter || diff != null ? (
        <div className="mt-1.5 flex min-h-[28px] items-center justify-between gap-2">
          {counter ? (
            <button type="button" disabled={disabled} aria-expanded={!!counts} onClick={() => setCounts(counts ? null : {})}
              className="-ml-1 inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-200 dark:hover:bg-brand-500/15">
              <Icon name="calculator" size={13} />金種で数える<Icon name={counts ? 'chevron-up' : 'chevron-down'} size={13} />
            </button>
          ) : <span />}
          <span aria-live="polite" className={cx(diff != null ? '' : 'invisible')}><DiffBadge diff={diff} /></span>
        </div>
      ) : null}
      {counts ? (
        <CashCounter label={label} counts={counts} onChange={(next) => {
          setCounts(next);
          onChange(Object.values(next).some((x) => x !== '' && x != null) ? String(countTotal(next)) : '');
        }} />
      ) : null}
    </div>
  );
}
