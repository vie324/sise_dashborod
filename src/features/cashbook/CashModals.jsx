import { useId, useMemo, useState } from 'react';
import Icon from '../../ui/Icon.jsx';
import { Banner, Button, Field, Input, Modal, Select, Spinner, cx } from '../../ui/primitives.jsx';
import { showToast } from '../../ui/feedback.jsx';
import { displayName } from '../../lib/access.js';
import { useStoreCash } from '../../lib/hooks.js';
import { dateJa, num, signedYen, yen } from '../../lib/format.js';
import { monthOf } from '../../../shared/dates.js';
import { isManualSalesCash, isSalonOneCashEntry } from '../../../shared/cashbook.js';
import { CASH_TYPES } from './constants.js';
import { EMPTY_BALANCE } from './calc.js';
import { CashField, DiffBadge, parseYen } from './CashCounter.jsx';
import { SignedAmount } from './parts.jsx';

// ============================================================
// レジ金チェック / 日次締め のダイアログ
// ============================================================

/** SalonOne の現金売上の取り込みで、出納帳がその金額になった結果（db-handlers-cashbook.js の status） */
const APPLIED = new Set(['imported', 'updated', 'unchanged', 'zero', 'removed']);

/** 取り込んだ後のレジの残高（手入力の売上が入った・締められた などで取り込まなかった時は、出納帳の残高のまま） */
const registerAfterImport = (r, date, base, imported) => {
  const res = ((r && r.results) || []).find((x) => x.date === date);
  return res && APPLIED.has(res.status) && res.amount != null ? base - imported + res.amount : base;
};

/** 差額を合わせるための記録（多い時は その他収入、少ない時は その他経費） */
const diffEntry = (d, { date, storeId, cashType, description }) => ({
  date,
  type: d > 0 ? 'income' : 'expense',
  category: d > 0 ? 'その他収入' : 'その他経費',
  description,
  amount: Math.abs(d),
  paymentMethod: 'CASH',
  cashType,
  store: storeId,
  recorder: displayName(),
});

// ------------------------------------------------------------
// レジ金チェック: 実際に数えたレジの現金と、計算上の残高（レジ区分）を照合し、
// 差があれば「その他収入 / その他経費」として記録して計算上の残高を合わせる。
// 旧画面は金庫・小口現金も含めた合計と比べていたため、金庫に入金がある店舗では
// レジが合っていても差異が出ていた。記録先と同じレジ区分で比べる。
// SalonOne が接続済みなら、開いた時に本日の現金売上を SalonOne から読み直して計算上の残高に含め、
// 確定時には必ず先に取り込み直す（取り込んだ後の会計を「差異」として記録しないため。
// 金額が変わっていなければサーバーは何もしない）。
// ------------------------------------------------------------
export function CashCheckModal({ initialStoreId, stores, byStore, today, entries = [], isDayClosed, storeName, onRecord, onImport, onClose }) {
  const [storeId, setStoreId] = useState(() => initialStoreId || (stores.length === 1 ? String(stores[0].id) : ''));
  const [actual, setActual] = useState('');
  const [busy, setBusy] = useState(false);
  const idp = useId();
  const so = useSalonOneCashOf(storeId, today, entries);
  const pendingImport = !!onImport && !!storeId && so.available && so.canImport;

  const base = storeId ? (byStore.get(storeId) || EMPTY_BALANCE).byCashType.register.balance : null;
  const theory = base != null ? base + (pendingImport ? so.pending : 0) : null;
  const actualN = parseYen(actual);
  const diff = actualN != null && theory != null ? actualN - theory : null;
  const closed = !!storeId && isDayClosed(today, storeId);
  const blocked = diff != null && diff !== 0 && closed;
  // SalonOne の金額を確かめている間は確定しない（取り込む前の売上を差異として記録しないため）
  const waiting = !!onImport && !!storeId && so.loading;

  const confirm = async (e) => {
    if (e) e.preventDefault();
    if (diff == null || busy || blocked || waiting) return;
    const name = storeName(storeId);
    setBusy(true);
    let theoryNow = theory;
    if (pendingImport && !closed) {
      const r = await onImport(storeId, [today]);
      if (!r) { setBusy(false); return; }
      // サーバーは SalonOne から読み直して取り込むので、取り込んだ金額で計算し直す
      theoryNow = registerAfterImport(r, today, base, so.imported);
    }
    const d = actualN - theoryNow;
    if (d === 0) {
      setBusy(false);
      showToast(`${name}：レジ金が一致しました（${yen(actualN)}）`, 'success');
      onClose();
      return;
    }
    const entry = await onRecord(diffEntry(d, {
      date: today, storeId, cashType: 'register',
      description: `レジ金チェック差異（${name}）実残高:${yen(actualN)} / 理論:${yen(theoryNow)}`,
    }));
    setBusy(false);
    if (entry) {
      showToast(`差額 ${signedYen(d)} を記録しました（${name}）`, 'warning');
      onClose();
    }
  };

  const formId = `${idp}-form`;
  return (
    <Modal open onClose={onClose} title="レジ金チェック" subtitle={stores.length > 1 && !storeId ? undefined : `${storeName(storeId)}・${dateJa(today)}`} size="sm" dirty={actual !== ''}
      footer={(
        <Button type="submit" form={formId} variant="primary" icon="check" loading={busy} disabled={diff == null || blocked || waiting} className="w-full sm:w-auto">
          {diff != null && diff !== 0 ? '差額を記録する' : '確定する'}
        </Button>
      )}>
      <form id={formId} onSubmit={confirm} className="space-y-4">
        {stores.length > 1 && !initialStoreId ? (
          <Field label="店舗" htmlFor={`${idp}-store`} required>
            <Select id={`${idp}-store`} value={storeId} onChange={(e) => { setStoreId(e.target.value); setActual(''); }}>
              <option value="">店舗を選択</option>
              {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
            </Select>
          </Field>
        ) : null}
        <CashField key={storeId} id={`${idp}-actual`} label="レジの現金" icon="banknote" value={actual} onChange={setActual} theory={theory} counter disabled={!storeId} autoFocus />
        <div className="rounded-xl bg-surface-2 px-3 py-2.5 text-xs leading-relaxed text-ink-2">
          {storeId && so.loading ? (
            <p className="flex items-center gap-1.5 text-muted"><Spinner size={12} />SalonOne の本日の現金売上を確認しています</p>
          ) : pendingImport && so.pending !== 0 ? (
            <p>計算上の残高には、まだ取り込んでいない SalonOne の本日の現金売上 <b className="num">{signedYen(so.pending)}</b> を入れています。確定すると先に取り込みます。</p>
          ) : pendingImport ? (
            <p>SalonOne の本日の現金売上（{yen(so.salon)}）は取り込み済みです。確定の前に最新の金額を確かめます。</p>
          ) : (
            <p>レジの現金を数えて、計算上の残高と合っているか確かめます。</p>
          )}
          {storeId && !so.loading && so.unknown ? <UnknownCashNote unknown={so.unknown} /> : null}
        </div>
        {storeId && so.error ? (
          <Banner tone="warn" title="SalonOne の本日の現金売上を確認できませんでした">
            計算上の残高に、まだ取り込んでいない本日の現金売上が入っていない可能性があります。差額を記録する前に、時間をおいて開き直してください。
          </Banner>
        ) : null}
        {diff != null && diff !== 0 && !closed ? (
          <p className="text-xs leading-relaxed text-ink-2">
            確定すると、差額を「{diff > 0 ? 'その他収入' : 'その他経費'}」としてレジに記録し、計算上の残高を数えた金額に合わせます。
          </p>
        ) : null}
        {blocked ? (
          <Banner tone="warn">本日（{dateJa(today)}）は締め済みのため、差額を記録できません。</Banner>
        ) : null}
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------
// 日次締め: 金庫・小口現金・レジの実残高を記録してその日をロックする。
// SalonOne が接続済みなら、その日の現金売上を取り込んでから締める（既定でオン）。
// 締めた後は取り込めないので、ここで取り込み忘れを防ぐ。
// 締め忘れた前の日も、その日の終わりの残高と比べて締められる
// ------------------------------------------------------------
function useSalonOneCashOf(storeId, date, entries) {
  // ダイアログを開くたびに SalonOne から読み直す（数分前の金額だと、その後の現金の会計が「差異」に見えてしまう）
  const cash = useStoreCash(storeId ? monthOf(date) : null, storeId, { fresh: true });
  const data = cash.data;
  return useMemo(() => {
    if (!storeId) return { loading: false, available: false };
    if (!data) return { loading: cash.loading, available: false, error: cash.error };
    if (data.mode !== 'live' || !data.linked) return { loading: false, available: false, demo: data.mode !== 'live' };
    const day = (data.days || []).find((d) => d.date === date);
    const salon = day ? Number(day.cashSales) || 0 : 0;
    // 複数の決済方法で内訳が無い会計（現金の分がわからないので salon に入っていない）
    const unknown = (data.cashUnknown || []).find((d) => d.date === date) || null;
    const mine = entries.filter((e) => String(e.store) === String(storeId) && e.date === date);
    const imported = mine.filter(isSalonOneCashEntry).reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const manual = mine.filter(isManualSalesCash).reduce((a, e) => a + (Number(e.amount) || 0), 0);
    // 手入力の売上がある日は取り込まない（二重になる）。それ以外は確定の前に必ず取り込み直す
    const canImport = manual === 0;
    const needsImport = canImport && salon !== imported;
    return { loading: false, available: true, salon, imported, manual, canImport, needsImport, pending: canImport ? salon - imported : 0, unknown };
  }, [data, cash.loading, cash.error, storeId, date, entries]);
}

function SalonOneCashRow({ info, day, checked, onChange, idp }) {
  if (info.error) {
    return (
      <Banner tone="warn" title={`SalonOne の${day}の現金売上を確認できませんでした`}>
        このまま締めると、この日の SalonOne の現金売上は後から取り込めません。時間をおいて開き直すか、出納帳 &gt; SalonOne突合 で取り込んでから締めてください。
      </Banner>
    );
  }
  if (info.loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-xs text-muted">
        <Spinner size={14} />SalonOne の{day}の現金売上を確認しています
      </div>
    );
  }
  if (!info.available) return null;
  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-3 dark:border-brand-500/30 dark:bg-brand-500/10">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
          <Icon name="plug" size={14} className="text-brand-600 dark:text-brand-300" />SalonOne の{day}の現金売上
        </span>
        <span className="text-[15px] font-bold text-ink num">{yen(info.salon)}</span>
      </div>
      {info.manual > 0 ? (
        <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
          手入力の現金売上（{yen(info.manual)}）があるため取り込みません。
          {info.manual !== info.salon ? <> SalonOne との差額 <b className="num">{signedYen(info.manual - info.salon)}</b> を確認してください。</> : ' 金額は一致しています。'}
        </p>
      ) : (
        <label htmlFor={`${idp}-import`} className="mt-2 flex cursor-pointer items-start gap-2 text-[13px] text-ink">
          <input id={`${idp}-import`} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
          <span>
            {info.needsImport ? 'レジの入金として取り込んでから締める' : 'SalonOne の最新の金額を確かめてから締める'}
            <span className="block text-xs text-ink-2">
              {!info.needsImport ? `取り込み済み（${yen(info.imported)}）。締める直前の SalonOne の金額で取り込み直します`
                : info.imported > 0 ? `取り込み済みの ${yen(info.imported)} を ${yen(info.salon)} に更新します` : '会計で受け取った現金を 1件の入金として記録します'}
            </span>
          </span>
        </label>
      )}
      {info.unknown ? <UnknownCashNote unknown={info.unknown} /> : null}
    </div>
  );
}

/** 現金と他の決済方法を組み合わせた会計で、内訳が無いもの（現金の分がわからないので取り込む金額に入っていない） */
function UnknownCashNote({ unknown }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-ink-2">
      <Icon name="triangle-alert" size={13} className="mt-px shrink-0 text-[#b07a00] dark:text-[#f6c75a]" />
      <span>
        現金とほかの決済方法を組み合わせた会計 {unknown.count}件（{yen(unknown.amount)}）は、決済の内訳が無いため含めていません。
        SalonOne の会計で内訳を登録してから開き直すと、現金の分が入ります。
      </span>
    </p>
  );
}

const CLOSE_ORDER = ['register', 'pettyCash', 'safe']; // 毎日数えるレジから

/**
 * @param {string} date     締める日（今日か、締め忘れた前の日）
 * @param {object} balance  その日の終わりの、計算上の残高
 */
export function DailyCloseModal({ date, today, storeId, storeName, balance, entries = [], onImport, onRecord, onConfirm, onClose }) {
  const [values, setValues] = useState({ safe: '', pettyCash: '', register: '' });
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [doImport, setDoImport] = useState(true);
  const [fixDiff, setFixDiff] = useState(false);
  const idp = useId();
  const b = balance || EMPTY_BALANCE;
  const past = date < today;
  const day = past ? dateJa(date, { weekday: false }) : '本日';
  const so = useSalonOneCashOf(storeId, date, entries);
  const willImport = !!onImport && so.available && so.canImport && doImport;
  // 取り込む予定の現金売上も、レジの計算上の残高に含めて見せる
  const theoryOf = (ct) => b.byCashType[ct].balance + (ct === 'register' && willImport ? so.pending : 0);
  const types = CLOSE_ORDER.map((v) => CASH_TYPES.find((c) => c.value === v));
  const counted = types.map((ct) => ({ ct, v: parseYen(values[ct.value]), theory: theoryOf(ct.value) }));
  const diffs = counted.filter((x) => x.v != null && x.v !== x.theory);
  const blanks = counted.filter((x) => x.v == null);
  const allSame = counted.every((x) => x.v === x.theory);

  // その日の記録（締める前の見直し用）
  const mine = entries.filter((e) => String(e.store) === String(storeId) && e.date === date && e.paymentMethod === 'CASH');
  const sum = (type) => mine.filter((e) => e.type === type).reduce((a, e) => a + (Number(e.amount) || 0), 0);

  // SalonOne の金額を確かめている間は締めない（締めた日は後から取り込めないため）
  const waiting = !!onImport && so.loading;

  const confirm = async (e) => {
    if (e) e.preventDefault();
    if (busy || waiting) return;
    setBusy(true);
    let register = theoryOf('register');
    if (willImport) {
      const r = await onImport(storeId, [date]);
      if (!r) { setBusy(false); return; }
      register = registerAfterImport(r, date, b.byCashType.register.balance, so.imported);
    }
    if (fixDiff && diffs.length) {
      for (const x of counted) {
        const d = x.v == null ? 0 : x.v - (x.ct.value === 'register' ? register : x.theory);
        if (d === 0) continue;
        const saved = await onRecord(diffEntry(d, { date, storeId, cashType: x.ct.value, description: `日次締めの差額（${x.ct.label}）数えた金額:${yen(x.v)} / 計算上:${yen(x.v - d)}` }));
        if (!saved) { setBusy(false); return; }
      }
    }
    const ok = await onConfirm({
      safe: parseYen(values.safe) || 0,
      pettyCash: parseYen(values.pettyCash) || 0,
      register: parseYen(values.register) || 0,
    }, notes.trim());
    setBusy(false);
    if (ok) onClose();
  };

  const formId = `${idp}-form`;
  return (
    <Modal open onClose={onClose} title={past ? `${dateJa(date)}を締める` : '本日の日次締め'} subtitle={past ? storeName(storeId) : `${storeName(storeId)}・${dateJa(date)}`} dirty={Object.values(values).some(Boolean) || !!notes}
      footer={(
        <Button type="submit" form={formId} variant="primary" icon="lock" loading={busy} disabled={waiting} className="w-full sm:w-auto">{willImport && so.needsImport ? '取り込んで締める' : '締める'}</Button>
      )}>
      <form id={formId} onSubmit={confirm} className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2.5 text-xs">
          <span className="font-semibold text-ink-2">{day}の現金の記録<span className="ml-1 font-normal text-muted num">{num(mine.length)}件</span></span>
          <span className="flex gap-3"><SignedAmount type="income" amount={sum('income')} /><SignedAmount type="expense" amount={sum('expense')} /></span>
        </div>
        {onImport ? <SalonOneCashRow info={so} day={day} checked={doImport} onChange={setDoImport} idp={idp} /> : null}

        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-xs leading-relaxed text-ink-2">{past ? 'その日の終わりの残高です。' : '現金を数えて入れてください。'}</p>
            <Button size="sm" variant="subtle" icon="check-check" className="shrink-0" disabled={allSame || waiting || counted.some((x) => x.theory < 0)} onClick={() => setValues(Object.fromEntries(counted.map((x) => [x.ct.value, String(x.theory)])))}>すべて計算と同じ</Button>
          </div>
          <div className="space-y-4">
            {counted.map(({ ct, theory }, i) => (
              <CashField key={ct.value} id={`${idp}-${ct.value}`} label={ct.label} icon={ct.icon} note={ct.note} counter={ct.value === 'register'} autoFocus={i === 0}
                value={values[ct.value]} onChange={(v) => setValues((p) => ({ ...p, [ct.value]: v }))} theory={theory} />
            ))}
          </div>
        </div>

        {diffs.length ? (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line px-3 py-2.5 text-[13px] text-ink">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded accent-brand-600" checked={fixDiff} onChange={(e) => setFixDiff(e.target.checked)} />
            <span className="min-w-0">
              差額を記録して、計算上の残高を合わせる
              <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-2">{diffs.map((x) => <span key={x.ct.value}>{x.ct.short} <b className="num">{signedYen(x.v - x.theory)}</b></span>)}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted">{fixDiff ? '「その他収入・その他経費」として記録します。締めた後は直せないので、金額を見直してから締めてください。' : '合わせない時は、差額が次の日にも残ります。'}</span>
            </span>
          </label>
        ) : null}

        <Field label="備考（任意）" htmlFor={`${idp}-notes`}>
          <Input id={`${idp}-notes`} placeholder="気づいたことがあれば" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <ul className="space-y-1 text-xs leading-relaxed text-muted">
          {blanks.length ? <li className={cx(blanks.length < 3 ? 'font-semibold text-[#8a5d00] dark:text-[#f9d27a]' : '')}>空欄（{blanks.map((x) => x.ct.short).join('・')}）は 0円として記録します</li> : null}
          <li>締めた後は、この日の記録を追加・編集・削除できません。締める人: {displayName()}</li>
        </ul>
      </form>
    </Modal>
  );
}

/** 締めた日の内容（カレンダー・履歴から開く） */
export function CloseDetailModal({ close, theory, storeName, canReopen, onReopen, onShowEntries, onClose }) {
  if (!close) return null;
  const rows = CLOSE_ORDER.map((v) => CASH_TYPES.find((c) => c.value === v)).map((ct) => {
    const value = Number(close[`${ct.value}Balance`]) || 0;
    const calc = theory ? theory.byCashType[ct.value].balance : null;
    // 0円は入力しなかった分のことがあるので、差は出さない
    return { ct, value, calc, diff: calc == null || (value === 0 && calc !== 0) ? null : value - calc };
  });
  return (
    <Modal open onClose={onClose} size="sm" title={dateJa(close.date)} subtitle={`${storeName(close.storeId)}・締め済み`}
      footer={(
        <div className="flex w-full items-center justify-between gap-2">
          {canReopen ? <Button variant="ghost" icon="lock-keyhole-open" className="!px-2.5" onClick={() => onReopen(close)}>締めを取り消す</Button> : <span />}
          <Button icon="list" onClick={() => onShowEntries(close.date)}>この日の記録</Button>
        </div>
      )}>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.ct.value} className="py-2.5 first:pt-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink"><Icon name={r.ct.icon} size={15} className="self-center text-muted" />{r.ct.label}</span>
              <span className="text-[17px] font-bold text-ink num">{yen(r.value)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted"><span>計算上 <span className="num">{r.calc == null ? '—' : yen(r.calc)}</span></span><DiffBadge diff={r.diff} /></div>
          </li>
        ))}
      </ul>
      {close.notes ? <p className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-[13px] leading-relaxed text-ink">{close.notes}</p> : null}
      <p className="mt-3 text-xs text-muted">締めた人: {close.closedBy || '不明'}{close.closedAt ? `・${new Date(close.closedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}</p>
    </Modal>
  );
}
