import { useMemo, useRef, useState } from 'react';
import { Badge, Button, Modal, cx } from '../../ui/primitives.jsx';
import NumberInput from '../../ui/number.jsx';
import { showToast } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { yen, yenShort } from '../../lib/format.js';
import { digitsOf, pastedCells } from '../../lib/number.js';
import { tierOf } from './parts.jsx';

const same = (a, b) => Number(a || 0) === Number(b || 0);

/**
 * 目標のまとめて入力。店舗かスタッフの一覧に、そのまま数字を打ち込んで一度に保存する（変えた所だけを保存。メモなどは残る）。
 *   - Enter・↑↓ で上下の人へ。表計算ソフトからの貼り付けもできる
 *   - 空欄に、前月の目標・前月の実績をまとめて入れられる
 *   - スタッフは店舗ごとに合計を出し、店舗の目標との差が分かる
 * @param {'store'|'staff'} scope
 * @param {Array<{ id:string, name:string, group:string, storeId:string, goal:Object|null, row?:Object, linked?:boolean }>} rows
 * @param {Array} fields  入力する項目（parts.jsx の GOAL_FIELDS）
 * @param {Array<{ label:string, short:string, of:(id:string) => Object|null }>} sources 空欄を埋める元（前月の目標・前月の実績）
 * @param {(storeId:string) => Object|null} [storeGoal] スタッフの合計と比べる店舗の目標
 * @param {(items:Array) => Promise<any>} onSave
 */
export default function GoalBulk({ scope, rows, fields, sources, storeGoal, months = 1, title, periodLabel, onSave, onClose }) {
  const [draft, setDraft] = useState({}); // { [id]: { [field]: '数字' } } 触った所だけ
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const gridRef = useRef(null);
  const staff = scope === 'staff';

  const saved = (r, f) => (r.goal && r.goal[f.key] ? String(r.goal[f.key]) : '');
  const valueOf = (r, f) => (draft[r.id] && draft[r.id][f.key] !== undefined ? draft[r.id][f.key] : saved(r, f));
  const changed = rows.map((r) => ({ r, values: Object.fromEntries(fields.filter((f) => !same(valueOf(r, f), saved(r, f))).map((f) => [f.key, valueOf(r, f)])) }))
    .filter((x) => Object.keys(x.values).length);
  const setCells = (cells) => {
    setDraft((d) => {
      const next = { ...d };
      for (const [id, key, v] of cells) next[id] = { ...(next[id] || {}), [key]: v };
      return next;
    });
    setError('');
  };

  // 空欄に入れられる数字（元ごと）
  const fills = (sources || []).map((src) => ({
    ...src,
    cells: rows.flatMap((r) => fields.filter((f) => !valueOf(r, f)).map((f) => [r.id, f.key, (src.of(r.id) || {})[f.key]]).filter((c) => c[2] > 0).map(([id, k, v]) => [id, k, String(v)])),
  })).filter((s) => s.cells.length);

  const groups = useMemo(() => {
    if (!staff) return [{ name: '', rows }];
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.group)) by.set(r.group, { name: r.group, storeId: r.storeId, rows: [] });
      by.get(r.group).rows.push(r);
    }
    return [...by.values()];
  }, [rows, staff]);
  const order = groups.flatMap((g) => g.rows);

  const focusCell = (ri, fi) => {
    const el = gridRef.current && gridRef.current.querySelector(`[data-cell="${ri}:${fi}"]`);
    if (!el) return false;
    el.focus();
    el.select();
    return true;
  };
  const onKeyDown = (e) => {
    const cell = e.target.dataset ? e.target.dataset.cell : null;
    if (!cell || e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); return; }
    const [ri, fi] = cell.split(':').map(Number);
    const d = e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey) ? 1 : e.key === 'ArrowUp' || e.key === 'Enter' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    focusCell(ri + d, fi);
  };
  // 表計算ソフトから、複数の行・列をまとめて貼り付ける
  const onPaste = (e) => {
    const cell = e.target.dataset ? e.target.dataset.cell : null;
    const table = cell ? pastedCells(e.clipboardData.getData('text')) : null;
    if (!table) return;
    e.preventDefault();
    const [ri, fi] = cell.split(':').map(Number);
    setCells(table.flatMap((line, i) => line.map((text, j) => {
      const r = order[ri + i];
      const f = fields[fi + j];
      return r && f ? [r.id, f.key, digitsOf(text, { decimal: f.decimal })] : null;
    }).filter(Boolean)));
  };

  const save = async () => {
    if (!changed.length || busy) return;
    setBusy(true);
    setError('');
    const items = changed.map(({ r, values }) => ({ scope, targetId: r.id, values }));
    const undo = changed.map(({ r, values }) => ({ scope, targetId: r.id, values: Object.fromEntries(Object.keys(values).map((k) => [k, (r.goal && r.goal[k]) || ''])) }));
    try {
      await onSave(items);
      showToast(`${items.length}${staff ? '名' : '店舗'}の目標を保存しました`, 'success', {
        duration: 8000,
        action: { label: '元に戻す', onClick: () => onSave(undo).then(() => showToast('元に戻しました', 'success'), (err) => showToast(err.message, 'error')) },
      });
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const sumOf = (list, key) => list.reduce((a, r) => a + Number(valueOf(r, { key }) || 0), 0);
  let line = -1;
  return (
    <Modal open onClose={onClose} title={title} subtitle={periodLabel} size="lg" dirty={changed.length > 0}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>やめる</Button>
          <Button variant="primary" icon="save" onClick={save} loading={busy} disabled={!changed.length}>{changed.length ? `${changed.length}${staff ? '名' : '店舗'}の目標を保存` : '保存'}</Button>
        </>
      )}>
      {fills.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink-2">空欄に入れる</span>
          {fills.map((s) => <Button key={s.label} size="sm" icon="copy" onClick={() => setCells(s.cells)}>{s.label}</Button>)}
        </div>
      ) : null}
      <div ref={gridRef} onKeyDown={onKeyDown} onPaste={onPaste} className="space-y-4">
        {groups.map((g) => {
          const goal = staff && storeGoal ? storeGoal(g.storeId) : null;
          return (
            <section key={g.name || 'all'} aria-label={g.name || title}>
              {g.name ? (
                <div className="grid gap-x-4 gap-y-1.5 border-b border-line-strong pb-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:items-end">
                  <h3 className="text-[13px] font-bold text-ink">{g.name}<span className="ml-1.5 text-[11px] font-medium text-muted">{g.rows.length}名の合計</span></h3>
                  {/* 列の見出しを兼ねて、店舗の合計と、店舗の目標との差 */}
                  <div className="grid grid-cols-2 gap-2">
                    {fields.map((f) => {
                      const sum = sumOf(g.rows, f.key);
                      const target = (goal && goal[f.key]) || 0;
                      return (
                        <div key={f.key} className="min-w-0 pr-2.5 text-right text-[11px] leading-snug text-ink-2 num">
                          <div className="text-muted">{f.label}</div>
                          <div className="truncate text-[13px] font-bold text-ink">{sum ? yen(sum) : '—'}</div>
                          {target ? (
                            <div className="truncate" title={`店舗の目標 ${yen(target)}`}>店舗の目標 {yenShort(target)}
                              {sum ? <span className={cx('ml-1 font-semibold', sum < target ? 'text-[#8a5d00] dark:text-[#f9d27a]' : 'text-[var(--text-good)]')}>{sum === target ? '一致' : `${sum > target ? '+' : '−'}${yenShort(Math.abs(sum - target))}`}</span> : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              <ul className="divide-y divide-line">
                {g.rows.map((r) => {
                  line += 1;
                  const ri = line;
                  const tier = staff ? tierOf(Object.fromEntries(fields.map((f) => [f.key, valueOf(r, f)])), r.row, months) : null;
                  return (
                    <li key={r.id} className={cx('py-2.5', staff ? 'sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:items-center sm:gap-4' : '')}>
                      <div className="mb-1.5 flex min-w-0 items-center justify-between gap-2 sm:mb-0 sm:block">
                        <div className={cx('truncate text-[13px] font-semibold text-ink', staff ? '' : 'sm:mb-1.5')}>{r.name}{r.linked === false ? <Badge tone="warn" className="ml-1.5">未連携</Badge> : null}</div>
                        <div className="shrink-0 text-[11px] text-muted num">
                          {[tier ? `ランク ${yen(tier.amount)}${months === 3 ? '/月' : ''}` : null, ...(sources || []).map((s) => {
                            const v = (s.of(r.id) || {}).consumedSales;
                            return v > 0 ? `${s.short} ${yenShort(v)}` : null;
                          })].filter(Boolean).join('・')}
                        </div>
                      </div>
                      <div className={cx('grid gap-2', staff ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-5')}>
                        {fields.map((f, fi) => {
                          const v = valueOf(r, f);
                          const touched = !same(v, saved(r, f));
                          return (
                            <label key={f.key} className="block min-w-0">
                              {staff ? null : <span className="mb-0.5 block truncate text-[11px] text-muted">{f.label}{f.unit === '円' ? '' : `・${f.unit}`}</span>}
                              <NumberInput value={v} decimal={f.decimal} onChange={(x) => setCells([[r.id, f.key, x]])} data-cell={`${ri}:${fi}`} aria-label={`${r.name} ${f.label}`} placeholder="未設定" enterKeyHint="next"
                                className={cx('!h-10 !px-2.5 !py-0 text-right', touched ? '!border-brand-500 !bg-brand-50 dark:!bg-brand-500/15' : '')} />
                            </label>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="mt-3 hidden text-[11px] text-muted sm:block">Enter で次の行へ進みます。Excel やスプレッドシートの列をコピーして、そのまま貼り付けることもできます。</p>
      {error ? <p role="alert" className="mt-3 flex items-start gap-1.5 text-[13px] font-medium text-[#b42323] dark:text-[#f08a8a]"><Icon name="circle-alert" size={14} className="mt-0.5 shrink-0" />{error}</p> : null}
    </Modal>
  );
}
