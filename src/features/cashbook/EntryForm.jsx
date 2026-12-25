import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../ui/Icon.jsx';
import { Banner, Button, Choice, Field, Input, Modal, Select, cx } from '../../ui/primitives.jsx';
import NumberInput from '../../ui/number.jsx';
import { displayName, isStoreIdAllowed } from '../../lib/access.js';
import { dateJa, yen } from '../../lib/format.js';
import { addDays, isDate } from '../../../shared/dates.js';
import { SALES_CATEGORIES } from '../../../shared/cashbook.js';
import { CASH_TYPES, DEFAULT_CATEGORY, TYPE_LABEL } from './constants.js';
import { categoryOptions, countsTreatment, frequentEntries } from './calc.js';

// ============================================================
// 記帳フォーム（追加・編集・複製）
// ------------------------------------------------------------
//   session.entry … 編集する記録
//   session.copy  … 複製する記録（日付は今日・記録者は自分にして、新しい記録として保存する）
//   session.type  … 新しく記帳する時の区分（入金 / 出金のどちらのボタンから開いたか）
//   session.date  … 新しく記帳する時の日付（カレンダーの日を押した時。無ければ今日）
// 上から順に入れるだけで終わるように、金額 → カテゴリ → 摘要 の順に置く。
// 「記録して続ける」は、区分・日付・店舗・カテゴリを残したまま次の記帳へ進む
// ============================================================

const defaultCount = (type, category) => (type === 'income' && countsTreatment(category) ? '1' : '0');

function initialForm({ entry, copy, type = 'income', date }, defaultStoreId, today) {
  const e = entry || copy;
  if (e) {
    const t = e.type === 'expense' ? 'expense' : 'income';
    return {
      date: entry ? e.date || today : today,
      type: t,
      category: e.category || DEFAULT_CATEGORY[t],
      description: e.description || '',
      amount: e.amount != null ? String(e.amount) : '',
      customerName: e.customerName || '',
      treatmentCount: String(e.treatmentCount || 0),
      paymentMethod: e.paymentMethod || 'CASH',
      cashType: e.cashType || 'register',
      store: e.store ? String(e.store) : defaultStoreId || '',
      recorder: entry ? e.recorder || '' : displayName(),
      notes: e.notes || '',
      selectedMenuId: '',
      pointDiscount: '',
    };
  }
  return {
    date: date || today,
    type,
    category: DEFAULT_CATEGORY[type],
    description: '',
    amount: '',
    customerName: '',
    treatmentCount: defaultCount(type, DEFAULT_CATEGORY[type]),
    paymentMethod: 'CASH',
    cashType: 'register',
    store: defaultStoreId || '',
    recorder: displayName(),
    notes: '',
    selectedMenuId: '',
    pointDiscount: '',
  };
}

const toInt = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : 0;
};

const TYPE_OPTIONS = [
  { value: 'income', icon: 'arrow-down-left', active: 'border-brand-500 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-100' },
  { value: 'expense', icon: 'arrow-up-right', active: 'border-[#d03b3b] bg-[#fbe9e9] text-[#9b2525] dark:border-[#e66767] dark:bg-[#d03b3b]/[0.15] dark:text-[#f3a3a3]' },
];

function TypeToggle({ value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="入金か出金か">
      {TYPE_OPTIONS.map((o) => {
        const on = value === o.value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.value)}
            className={cx('flex h-11 items-center justify-center gap-2 rounded-xl border-2 text-sm font-semibold transition-colors',
              on ? o.active : 'border-line text-ink-2 hover:bg-surface-2')}>
            <Icon name={on ? 'check' : o.icon} size={16} />{TYPE_LABEL[o.value]}
          </button>
        );
      })}
    </div>
  );
}

/** ラジオの代わりに並べるボタン（見出し付き） */
function Choices({ label, aside, children }) {
  const id = useId();
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2"><span id={id} className="text-xs font-semibold text-ink-2">{label}</span>{aside}</div>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export default function EntryForm({ session, onClose, stores, defaultStoreId, today, menu, customerNames, entries, isDayClosed, storeName, onSubmit, onCopy, onDelete, onOpenMenuManager }) {
  const editing = session.entry || null;
  const [form, setForm] = useState(() => initialForm(session, defaultStoreId, today));
  const [base, setBase] = useState(form); // 入力したかどうかを比べる元（続けて記帳する時は、残した内容から）
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // 続けて記帳している時の「記録しました」
  const [extra, setExtra] = useState(() => !!editing && !!editing.customerName);
  const [savedCount, setSavedCount] = useState(0);
  const amountRef = useRef(null);
  const bodyRef = useRef(null);
  const idp = useId();
  const fid = (name) => `${idp}-${name}`;

  const set = (patch) => {
    setForm((p) => ({ ...p, ...patch }));
    setNotice(null);
    setErrors((er) => (Object.keys(patch).some((k) => er[k]) ? { ...er, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) } : er));
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  const income = form.type === 'income';
  const sales = income && SALES_CATEGORIES.includes(form.category);
  const menus = menu.activeMenus;
  const coupons = menu.activeCoupons;
  const hasMenus = menus.length > 0 || coupons.length > 0;

  const amount = toInt(form.amount);
  const discount = sales ? Math.max(0, toInt(form.pointDiscount)) : 0;
  const effective = Math.max(0, amount - discount);
  const closed = !!form.store && isDate(form.date) && isDayClosed(form.date, form.store);
  const categories = useMemo(() => categoryOptions(form.type, form.category), [form.type, form.category]);
  // よく使う記録（新しく記帳する時だけ。選んだ店舗のもの）
  const often = useMemo(() => (editing ? [] : frequentEntries(entries, { type: form.type, store: form.store, today })), [editing, entries, form.type, form.store, today]);

  const changeType = (type) => {
    if (type === form.type) return;
    const category = DEFAULT_CATEGORY[type];
    set({ type, category, selectedMenuId: '', pointDiscount: '', treatmentCount: defaultCount(type, category) });
  };
  // 施術回数は、手で直していなければカテゴリに合わせる
  const changeCategory = (category) => set({
    category, ...(form.treatmentCount === defaultCount(form.type, form.category) ? { treatmentCount: defaultCount(form.type, category) } : {}),
  });

  // メニューを選ぶと摘要・金額・カテゴリを自動で入れる
  const selectMenu = (menuId) => {
    if (!menuId) { set({ selectedMenuId: '', description: '', amount: '' }); return; }
    const item = [...menus, ...coupons].find((m) => String(m.id) === menuId);
    if (!item) return;
    const category = item.itemType === 'coupon' ? '回数券販売' : '施術売上';
    set({ selectedMenuId: menuId, description: item.name, amount: String(item.price), category, treatmentCount: defaultCount('income', category) });
  };

  const validate = () => {
    const er = {};
    if (!form.store) er.store = '店舗を選択してください';
    else if (!stores.some((s) => String(s.id) === form.store) || !isStoreIdAllowed(form.store)) er.store = 'この店舗への記帳権限がありません';
    if (!isDate(form.date)) er.date = '日付を入力してください';
    if (!(amount > 0)) er.amount = '金額を入力してください';
    if (discount > amount && amount > 0) er.pointDiscount = '割引が金額を超えています';
    return er;
  };

  const save = async (next) => {
    if (busy || closed) return;
    const er = validate();
    setErrors(er);
    if (er.pointDiscount) setExtra(true);
    if (Object.keys(er).length) {
      if (er.amount && amountRef.current) amountRef.current.focus();
      else if (bodyRef.current) { const el = bodyRef.current.querySelector(`[id="${fid(er.store ? 'store' : er.date ? 'date' : 'discount')}"]`); if (el) el.focus(); }
      return;
    }
    const payload = {
      date: form.date,
      type: form.type,
      category: form.category,
      description: discount > 0 ? `${form.description || ''}（ポイント割引 -${yen(discount)}）` : form.description,
      amount: effective,
      // 出金に顧客名・施術回数が残ると集計が狂うので、入金のときだけ送る
      customerName: income ? form.customerName.trim() : '',
      treatmentCount: income ? Math.max(0, toInt(form.treatmentCount)) : 0,
      paymentMethod: form.paymentMethod || 'CASH',
      cashType: form.cashType,
      store: form.store,
      recorder: form.recorder.trim() || displayName(),
      notes: form.notes,
    };
    setBusy(true);
    const ok = await onSubmit(payload, editing, { quiet: next });
    setBusy(false);
    if (!ok) return;
    if (!next) { onClose(); return; }
    const fresh = { ...form, amount: '', description: '', customerName: '', selectedMenuId: '', pointDiscount: '', treatmentCount: defaultCount(form.type, form.category) };
    setForm(fresh);
    setBase(fresh);
    setSavedCount((n) => n + 1);
    setNotice(`${TYPE_LABEL[payload.type]} ${yen(payload.amount)}（${payload.description || payload.category}）を記録しました`);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  // 続けて記帳する時は、金額から入れ直す
  useEffect(() => { if (savedCount && amountRef.current) amountRef.current.focus({ preventScroll: true }); }, [savedCount]);

  // Enter: 金額からは摘要へ進む。スマホの「完了」はキーボードを閉じるだけにする（途中の内容で記録されないように）。PC は記録する
  const onKeyDown = (e) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); save(!editing); return; }
    if (e.target.tagName !== 'INPUT') return;
    if (e.target === amountRef.current) { e.preventDefault(); const next = document.getElementById(fid('desc')); if (next) next.focus(); }
    else if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); e.target.blur(); }
  };

  const formId = fid('form');
  const canSubmit = !busy && !closed && stores.length > 0;
  const yesterday = addDays(today, -1);

  return (
    <Modal
      open
      onClose={onClose}
      dirty={dirty}
      bodyRef={bodyRef}
      title={editing ? '記録を編集' : session.copy ? '複製して記帳' : '入出金を記帳'}
      subtitle={stores.length === 1 ? stores[0].name : undefined}
      footer={(
        <div className="flex w-full items-center justify-between gap-2">
          {editing ? (
            <div className="flex">
              <Button variant="ghost" icon="trash-2" className="!px-2.5" onClick={() => onDelete(editing)} disabled={busy}>削除</Button>
              <Button variant="ghost" icon="copy" className="!px-2.5" onClick={() => onCopy(editing)} disabled={busy}>複製</Button>
            </div>
          ) : <Button variant="ghost" onClick={onClose} disabled={busy} className="hidden sm:inline-flex">キャンセル</Button>}
          <div className={cx('flex min-w-0 gap-2', editing ? '' : 'flex-1 sm:flex-none')}>
            {editing ? null : <Button onClick={() => save(true)} disabled={!canSubmit} className="flex-1 !px-3 sm:flex-none">記録して続ける</Button>}
            <Button type="submit" form={formId} variant="primary" icon={editing ? 'check' : 'plus'} loading={busy} disabled={!canSubmit} className={editing ? '' : 'flex-1 sm:flex-none'}>
              {editing ? '更新する' : '記録する'}
            </Button>
          </div>
        </div>
      )}
    >
      <form id={formId} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(false); }}
        onKeyDown={onKeyDown}>
        {notice ? <p role="status" key={savedCount} className="flex animate-fade-in items-center gap-1.5 rounded-xl bg-[#e7f6e7] px-3 py-2 text-xs font-semibold text-[#0f5f12] dark:bg-[#0ca30c]/15 dark:text-[#7fe08a]"><Icon name="circle-check" size={14} className="shrink-0" /><span className="min-w-0 flex-1">{notice}</span></p> : null}
        <TypeToggle value={form.type} onChange={changeType} />

        {often.length ? (
          <div className="-mx-4 sm:-mx-5" role="group" aria-label="よく使う記録">
            <div className="flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] sm:px-5">
              {often.map((o) => (
                <button key={o.key} type="button" onClick={() => set({ category: o.category || form.category, description: o.description, amount: String(o.amount), cashType: o.cashType, selectedMenuId: '', treatmentCount: defaultCount(form.type, o.category) })}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 text-xs text-ink-2 hover:border-line-strong hover:text-ink">
                  <span className="max-w-[9rem] truncate font-semibold">{o.label}</span><span className="num text-muted">{yen(o.amount)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <Field label="金額" htmlFor={fid('amount')} required error={errors.amount}>
          <span className="relative block">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-lg font-bold text-muted">¥</span>
            <NumberInput id={fid('amount')} inputRef={amountRef} data-autofocus placeholder="0" enterKeyHint="next" value={form.amount} onChange={(v) => set({ amount: v, selectedMenuId: '' })}
              aria-required="true" aria-invalid={errors.amount ? 'true' : undefined} className="!pl-9 text-right !text-2xl font-bold" />
          </span>
        </Field>

        {income && hasMenus ? (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-ink-2" htmlFor={fid('menu')}>メニュー・クーポンから選ぶ</label>
              {onOpenMenuManager ? (
                <button type="button" onClick={onOpenMenuManager} className="inline-flex items-center gap-1 rounded-md px-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300"><Icon name="settings" size={13} />編集</button>
              ) : null}
            </div>
            <Select id={fid('menu')} value={form.selectedMenuId} onChange={(e) => selectMenu(e.target.value)}>
              <option value="">選ばない（金額を入力）</option>
              {menus.length ? <optgroup label="メニュー">{menus.map((m) => <option key={m.id} value={String(m.id)}>{m.name}（{yen(m.price)}）</option>)}</optgroup> : null}
              {coupons.length ? <optgroup label="クーポン">{coupons.map((m) => <option key={m.id} value={String(m.id)}>{m.name}（{yen(m.price)}）</option>)}</optgroup> : null}
            </Select>
          </div>
        ) : null}

        <Choices label="カテゴリ">
          {categories.map((c) => <Choice key={c} on={form.category === c} onClick={() => changeCategory(c)}>{c}</Choice>)}
        </Choices>
        {sales && form.paymentMethod === 'CASH' ? (
          <p className="!mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-ink-2">
            <Icon name="plug" size={13} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-300" />
            <span>SalonOne で会計した現金は、日次締めの時に自動で入ります。ここにも書くと二重になります。</span>
          </p>
        ) : null}

        <Field label="摘要・メモ" htmlFor={fid('desc')}>
          <Input id={fid('desc')} enterKeyHint="done" placeholder={income ? '例: 釣銭の補充' : '例: タオルのクリーニング代'} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>

        <div className={cx('grid gap-4', stores.length > 1 ? 'sm:grid-cols-2' : '')}>
          <Field label="日付" htmlFor={fid('date')} required error={errors.date}>
            <div className="flex gap-1.5">
              {[[today, '今日'], [yesterday, '昨日']].map(([d, label]) => (
                <button key={d} type="button" aria-pressed={form.date === d} onClick={() => set({ date: d })}
                  className={cx('shrink-0 rounded-xl border px-3 text-xs font-semibold', form.date === d ? 'border-brand-600 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-500/15 dark:text-brand-100' : 'border-line text-ink-2 hover:bg-surface-2')}>{label}</button>
              ))}
              <Input id={fid('date')} type="date" value={form.date} max="2099-12-31" aria-required="true" className="min-w-0 !px-2" onChange={(e) => set({ date: e.target.value })} />
            </div>
          </Field>
          {stores.length > 1 ? (
            <Field label="店舗" htmlFor={fid('store')} required error={errors.store}>
              <Select id={fid('store')} value={form.store} aria-required="true" aria-invalid={errors.store ? 'true' : undefined} onChange={(e) => set({ store: e.target.value })}>
                <option value="">店舗を選択</option>
                {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
              </Select>
            </Field>
          ) : null}
        </div>
        {stores.length === 1 && errors.store ? <p className="text-xs font-medium text-[#b42323] dark:text-[#f08a8a]">{errors.store}</p> : null}
        {closed ? (
          <Banner tone="warn" title="この日は締め済みです">
            {dateJa(form.date)}（{storeName(form.store)}）は日次締め済みのため、{editing ? '変更' : '記帳'}できません。別の日付を選んでください。
          </Banner>
        ) : null}

        <Choices label={income ? '入れる所' : '出した所'}>
          {[...CASH_TYPES].reverse().map((c) => <Choice key={c.value} icon={c.icon} on={form.cashType === c.value} onClick={() => set({ cashType: c.value })}>{c.label}</Choice>)}
        </Choices>

        <div className="rounded-xl border border-line">
          <button type="button" onClick={() => setExtra(!extra)} aria-expanded={extra} className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-ink-2 hover:bg-surface-2">
            <Icon name={extra ? 'chevron-up' : 'chevron-down'} size={15} className="shrink-0 text-muted" />
            <span className="shrink-0">{income ? 'お客様・割引・記録者' : '記録者'}</span>
            {extra ? null : <span className="min-w-0 truncate font-normal text-muted">{[income ? form.customerName : '', income && toInt(form.treatmentCount) ? `施術 ${toInt(form.treatmentCount)}回` : '', form.recorder].filter(Boolean).join('・')}</span>}
          </button>
          {extra ? (
            <div className="grid gap-3 border-t border-line p-3 sm:grid-cols-2">
              {income ? (
                <>
                  <Field label="お客様のお名前" htmlFor={fid('customer')}>
                    <Input id={fid('customer')} list={fid('names')} autoComplete="off" placeholder="例: 山田 花子" value={form.customerName} onChange={(e) => set({ customerName: e.target.value })} />
                    <datalist id={fid('names')}>{customerNames.map((n) => <option key={n} value={n} />)}</datalist>
                  </Field>
                  <Field label="施術回数" htmlFor={fid('count')}>
                    <NumberInput id={fid('count')} value={form.treatmentCount} onChange={(v) => set({ treatmentCount: v })} />
                  </Field>
                </>
              ) : null}
              {sales ? (
                <Field label="ポイント割引・ギフト券（円）" htmlFor={fid('discount')} error={errors.pointDiscount}
                  hint={discount > 0 && amount > 0 ? `受け取る金額 ${yen(effective)}（${yen(amount)} − ${yen(discount)}）` : '使われた分だけ入金額から差し引きます'}>
                  <NumberInput id={fid('discount')} placeholder="0" value={form.pointDiscount} onChange={(v) => set({ pointDiscount: v })} />
                </Field>
              ) : null}
              <Field label="記録者" htmlFor={fid('recorder')} hint={editing ? '記録者は変更できません' : undefined}>
                <Input id={fid('recorder')} placeholder="スタッフ名" value={form.recorder} disabled={!!editing} onChange={(e) => set({ recorder: e.target.value })} />
              </Field>
            </div>
          ) : null}
        </div>
        {discount > 0 && !extra ? <p className="text-xs text-ink-2">受け取る金額 <b className="num">{yen(effective)}</b>（割引 {yen(discount)} を引いた後）</p> : null}

        {income && !hasMenus && !menu.loading && onOpenMenuManager ? (
          <Banner tone="info" action={<Button size="sm" variant="subtle" icon="plus" onClick={onOpenMenuManager}>メニュー登録</Button>}>
            メニューを登録すると、選ぶだけで金額が入ります。
          </Banner>
        ) : null}
      </form>
    </Modal>
  );
}
