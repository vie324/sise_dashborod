import { useEffect, useRef, useState } from 'react';
import { saveLeadRecord } from '../../lib/hooks.js';
import { Button, Choice, Field, IconButton, Input, Modal, Select, Textarea, cx } from '../../ui/primitives.jsx';
import { confirmDialog, showToast } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { dateJa } from '../../lib/format.js';
import { LOST_REASONS } from '../../../shared/leads.js';
import { boughtPlan, leadKey, leadName, leadWhen } from './parts.jsx';

const OTHER = '__other__';
const QUICK_PLANS = 6; // ボタンで出すプランの数（残りは選択欄から）

/** 選択欄で選んだ値（選択肢に無いものは「その他」+ 入力） */
const pick = (value, options) => (value && !options.includes(value) ? { sel: OTHER, text: value } : { sel: value || '', text: '' });

function formOf(row, data, outcome) {
  const rec = row.record;
  const bought = boughtPlan(row);
  return {
    outcome: outcome || (rec ? rec.outcome : bought ? 'contracted' : ''),
    plan: pick((rec && rec.plan) || bought, data.planOptions),
    tags: (rec && rec.reasons) || [],
    reason: (rec && rec.reason) || '',
    menu: pick((rec && rec.menu) || '', data.menuOptions),
  };
}
const valueOf = (x) => (x.sel === OTHER ? x.text.trim() : x.sel);

/**
 * 1人の記録（契約できた=プラン／できなかった=理由のタブ・メモ、メニュー）。
 * 「保存して次へ」で、開いた時の一覧の並びのまま、まだ記録していない次の人へ進む
 * @param {Object} data      新規台帳の一覧（/api/salonone leads）
 * @param {Array}  queue     開いた時に一覧に出ていた人の key（記録して一覧から外れても、順番を保つ）
 * @param {string|null} openKey
 * @param {'contracted'|'lost'} [preset] 一覧のボタンから開いた時の結果
 * @param {(key:string|null) => void} onMove
 */
export default function LeadEditor({ data, month, queue, openKey, preset, showStore, onMove }) {
  const rows = new Map(data.rows.map((r) => [leadKey(r), r]));
  const row = openKey ? rows.get(openKey) : null;
  const [state, setState] = useState(null); // { key, form, base }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const bodyRef = useRef(null);
  if (row && (!state || state.key !== openKey)) {
    const form = formOf(row, data, state ? undefined : preset);
    setState({ key: openKey, form, base: JSON.stringify(form) });
    setError('');
  }
  // 閉じたら、次に開いた時に最初から
  useEffect(() => { if (!openKey) { setState(null); setNotice(''); } }, [openKey]);

  const form = state ? state.form : null;
  const set = (patch) => { setState((s) => ({ ...s, form: { ...s.form, ...patch } })); setError(''); };
  const dirty = !!state && JSON.stringify(state.form) !== state.base;

  const index = queue.indexOf(openKey);
  // まだ記録していない次の人（後ろに居なければ、前に戻って残っている人）
  const waiting = queue.filter((k) => k !== openKey && rows.has(k) && !rows.get(k).record);
  const nextKey = waiting.find((k) => queue.indexOf(k) > index) || waiting[0] || null;

  const go = async (key) => {
    if (!key) return;
    if (dirty && !(await confirmDialog({ title: '入力した内容を破棄しますか？', message: 'まだ保存していません。', confirmLabel: '破棄して移る', cancelLabel: '入力に戻る', variant: 'danger' }))) return;
    setNotice('');
    onMove(key);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  const body = (f) => ({
    month, storeId: row.storeId, rid: row.rid, outcome: f.outcome, plan: valueOf(f.plan), reasons: f.tags, reason: f.reason,
    menu: row.menus.length ? row.menus.join('・') : valueOf(f.menu),
  });

  const save = async (next) => {
    if (!form.outcome) { setError('契約できたか・できなかったかを選んでください'); return; }
    if (form.outcome === 'contracted' && !valueOf(form.plan)) { setError('契約したプランを選んでください'); return; }
    if (form.outcome === 'lost' && !form.tags.length && !form.reason.trim()) { setError('契約できなかった理由を選ぶか、メモを入力してください'); return; }
    setBusy(true);
    setError('');
    try {
      await saveLeadRecord(body(form));
      if (next && nextKey) {
        setNotice(`${leadName(row)}を記録しました（未記録は あと${waiting.length}名）`);
        onMove(nextKey);
        if (bodyRef.current) bodyRef.current.scrollTop = 0;
      } else {
        showToast(waiting.length ? '記録しました' : '記録しました。一覧に未記録の方はもういません', 'success');
        onMove(null);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    const before = formOf(row, data);
    const target = body(before);
    setBusy(true);
    setError('');
    try {
      await saveLeadRecord({ ...target, outcome: '' });
      onMove(null);
      showToast('記録を消しました', 'success', {
        duration: 8000,
        action: { label: '元に戻す', onClick: () => saveLeadRecord(target).then(() => showToast('元に戻しました', 'success'), (e) => showToast(e.message, 'error')) },
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const open = !!row && !!form;
  const bought = row ? boughtPlan(row) : '';
  const plans = data.planOptions;
  const quick = open ? [...new Set([...plans.slice(0, QUICK_PLANS), ...(plans.includes(form.plan.sel) ? [form.plan.sel] : [])])] : [];
  const others = plans.filter((p) => !quick.includes(p));

  return (
    <Modal open={open} onClose={() => onMove(null)} dirty={dirty} bodyRef={bodyRef}
      title={row ? leadName(row) : ''}
      subtitle={row ? [queue.length > 1 && index >= 0 ? `${index + 1} / ${queue.length}` : null, leadWhen(row, showStore)].filter(Boolean).join('・') : ''}
      headerActions={queue.length > 1 && index >= 0 ? (
        <>
          <IconButton icon="chevron-left" label="前の人" size="sm" onClick={() => go(queue[index - 1])} disabled={busy || index === 0} className="disabled:opacity-30" />
          <IconButton icon="chevron-right" label="次の人" size="sm" onClick={() => go(queue[index + 1])} disabled={busy || index === queue.length - 1} className="disabled:opacity-30" />
        </>
      ) : null}
      footer={open ? (
        <div className="flex w-full items-center justify-between gap-2">
          {row.record ? <Button variant="ghost" icon="trash-2" className="!px-2.5" onClick={clear} disabled={busy}>消す</Button> : <span />}
          <div className="flex min-w-0 gap-2">
            {nextKey ? <Button onClick={() => save(false)} disabled={busy}>保存</Button> : null}
            <Button variant="primary" icon="save" iconRight={nextKey ? 'chevron-right' : undefined} onClick={() => save(true)} loading={busy}>{nextKey ? '保存して次へ' : '保存'}</Button>
          </div>
        </div>
      ) : null}>
      {open ? (
        <div className="space-y-4" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) { e.preventDefault(); save(true); } }}>
          {notice ? <p role="status" key={notice} className="flex animate-fade-in items-center gap-1.5 rounded-xl bg-[#e7f6e7] px-3 py-2 text-xs font-semibold text-[#0f5f12] dark:bg-[#0ca30c]/15 dark:text-[#7fe08a]"><Icon name="circle-check" size={14} className="shrink-0" />{notice}</p> : null}
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-2xl bg-surface-2 p-3 text-[13px]">
            <div><dt className="text-[11px] text-muted">担当</dt><dd className="text-ink">{row.staffName || '—'}</dd></div>
            <div><dt className="text-[11px] text-muted">媒体</dt><dd className="text-ink">{row.sourceName || '—'}{row.sourceName && row.channelLabel !== row.sourceName ? `（${row.channelLabel}）` : ''}</dd></div>
            <div className="col-span-2"><dt className="text-[11px] text-muted">SalonOne でのプランの購入</dt><dd className="text-ink">{row.salonOne.plans.length ? row.salonOne.plans.map((p) => `${p.name}（${dateJa(p.date, { weekday: false })}）`).join('・') : row.salonOne.joined ? '入会' : 'なし'}</dd></div>
            {row.menus.length ? <div className="col-span-2"><dt className="text-[11px] text-muted">メニュー（SalonOne）</dt><dd className="text-ink">{row.menus.join('・')}</dd></div> : null}
          </dl>

          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="契約できたか">
            {[['contracted', '契約できた', 'circle-check'], ['lost', '契約できなかった', 'circle-x']].map(([v, label, icon]) => (
              <button key={v} type="button" role="radio" aria-checked={form.outcome === v} onClick={() => set({ outcome: v })}
                className={cx('flex min-h-[52px] items-center justify-center gap-1.5 rounded-xl border px-2 text-[14px] font-semibold transition-colors',
                  form.outcome === v
                    ? v === 'contracted' ? 'border-[#0ca30c] bg-[#e7f6e7] text-[#0f5f12] dark:bg-[#0ca30c]/15 dark:text-[#7fe08a]' : 'border-[#d03b3b] bg-[#fbe9e9] text-[#9b2525] dark:bg-[#d03b3b]/18 dark:text-[#f3a3a3]'
                    : 'border-line bg-surface text-ink-2 hover:bg-surface-2')}>
                <Icon name={icon} size={17} className="shrink-0" />{label}
              </button>
            ))}
          </div>

          {form.outcome === 'contracted' ? (
            <div>
              <p className="field-label" id="lead-plan-label">契約したプラン</p>
              {quick.length ? (
                <div role="radiogroup" aria-labelledby="lead-plan-label" className="flex flex-wrap gap-1.5">
                  {quick.map((p) => <Choice key={p} on={form.plan.sel === p} onClick={() => set({ plan: { sel: p, text: '' } })}>{p}</Choice>)}
                  {others.length ? null : <Choice on={form.plan.sel === OTHER} onClick={() => set({ plan: { sel: OTHER, text: form.plan.text } })}>その他（入力する）</Choice>}
                </div>
              ) : null}
              {others.length ? (
                <Select className="mt-2" value={others.includes(form.plan.sel) || form.plan.sel === OTHER ? form.plan.sel : ''} aria-label="ほかのプラン"
                  onChange={(e) => set({ plan: { sel: e.target.value, text: form.plan.text } })}>
                  <option value="">ほかのプランから選ぶ</option>
                  {others.map((p) => <option key={p} value={p}>{p}</option>)}
                  <option value={OTHER}>その他（入力する）</option>
                </Select>
              ) : null}
              {form.plan.sel === OTHER || !plans.length ? (
                <Input className="mt-2" value={form.plan.text} maxLength={60} placeholder="プラン名" aria-label="プラン名" onChange={(e) => set({ plan: { sel: OTHER, text: e.target.value } })} />
              ) : null}
              {bought ? <p className="mt-1.5 text-xs text-muted">SalonOne では「{bought}」を購入しています</p> : null}
            </div>
          ) : null}

          {form.outcome === 'lost' ? (
            <>
              <fieldset>
                <legend className="field-label">契約できなかった理由<span className="ml-1 font-normal text-muted">（当てはまるものをすべて）</span></legend>
                <div className="flex flex-wrap gap-1.5">
                  {LOST_REASONS.map((c) => {
                    const on = form.tags.includes(c);
                    return <Choice key={c} role="check" tone="bad" on={on} onClick={() => set({ tags: on ? form.tags.filter((x) => x !== c) : [...form.tags, c] })}>{c}</Choice>;
                  })}
                </div>
              </fieldset>
              <Field label="メモ（任意）" htmlFor="lead-reason">
                <Textarea id="lead-reason" value={form.reason} maxLength={400} onChange={(e) => set({ reason: e.target.value })} placeholder="例: 結婚式が終わる来月から始めたい" />
              </Field>
            </>
          ) : null}

          {row.menus.length || !form.outcome ? null : (
            <Field label="メニュー（任意）" htmlFor="lead-menu" hint="SalonOne からメニューが届かない時に選びます">
              <Select id="lead-menu" value={form.menu.sel} onChange={(e) => set({ menu: { sel: e.target.value, text: form.menu.text } })}>
                <option value="">選ばない</option>
                {data.menuOptions.map((m) => <option key={m} value={m}>{m}</option>)}
                <option value={OTHER}>その他（入力する）</option>
              </Select>
              {form.menu.sel === OTHER ? <Input className="mt-2" value={form.menu.text} maxLength={60} onChange={(e) => set({ menu: { sel: OTHER, text: e.target.value } })} placeholder="メニュー名" aria-label="メニュー名" /> : null}
            </Field>
          )}

          {error ? <p role="alert" className="flex items-center gap-1.5 text-[13px] font-medium text-[#b42323] dark:text-[#f08a8a]"><Icon name="circle-alert" size={14} />{error}</p> : null}
        </div>
      ) : null}
    </Modal>
  );
}
