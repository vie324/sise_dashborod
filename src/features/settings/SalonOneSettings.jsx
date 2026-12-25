import { useEffect, useMemo, useState } from 'react';
import { Card, Button, Badge, Banner, Select, Input, Field, EmptyState, Skeleton, cx } from '../../ui/primitives.jsx';
import { showToast } from '../../ui/feedback.jsx';
import Icon from '../../ui/Icon.jsx';
import { salonOne, salonOnePost } from '../../lib/api.js';
import { useResource, useStores, useStaffList, saveDashConfig, refreshSalonOne, invalidate } from '../../lib/hooks.js';
import { CHANNELS, guessChannel, channelLabel } from '../../../shared/channels.js';
import { copyText } from './clipboard.js';
import { roleLabel, isOwnerRole } from '../../../shared/roles.js';
import { monthOf, todayJst, addMonths, formatMonthJa } from '../../../shared/dates.js';
import { yen } from '../../lib/format.js';

// 名前の表記ゆれ（全角/半角スペース・敬称）を吸収して比較する
const normName = (s) => String(s || '').replace(/[\s　]/g, '').replace(/(さん|先生)$/, '').toLowerCase();

function SetupSteps() {
  return (
    <ol className="space-y-3 text-[13px] leading-relaxed text-ink-2">
      {[
        <>SalonOne の管理画面で <strong className="text-ink">ブランド管理 &gt; 「API連携」</strong> を開き、新しいキーを発行します（名前: 社内分析ダッシュボード／有効期限: 1年がおすすめ）。
          <span className="mt-1 block text-xs text-muted">
            <strong className="text-ink-2">「サロンワンのログインを必須にする」は最初からチェックが入っているので、外します</strong>（このダッシュボードはサロンワンにログインせずにデータを読むため、ログイン必須のキーは使えません）。
            「カルテ・問診票を含める」はチェックを入れます（施術ツールに問診票の内容を出すため）。「個人情報を含める」は、施術ツールのカウンセリング・新規台帳でお客様のお名前を出したい場合にチェックします（外すと顧客番号で表示します）。
          </span></>,
        <>発行した時に表示された<strong className="text-ink">キーの全体</strong>をコピーします（一覧に出る「so_analytics_xxxx…」は先頭だけなので使えません）。
          Vercel の Settings &gt; Environment Variables で <code className="rounded bg-surface-3 px-1">SALONONE_API_KEY</code> に貼り、Environments に <strong className="text-ink">Production</strong> を入れて保存し、Deployments から本番を <strong className="text-ink">Redeploy</strong> します。</>,
        <>このページの <strong className="text-ink">使っているキー</strong> の先頭が SalonOne の一覧のキーと同じか確かめ、<strong className="text-ink">接続テスト</strong> で各データが取得できるか確認します。店舗・スタッフ・来店経由の対応付けは下で行います。</>,
      ].map((t, i) => (
        <li key={i} className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">{i + 1}</span>
          <span>{t}</span>
        </li>
      ))}
    </ol>
  );
}

/** 本番が使っているキーの先頭（SalonOne の「API連携」の一覧と見比べる）と、貼り方の間違い */
function KeyHint({ hint, failed }) {
  if (!hint) return null;
  return (
    <div className="rounded-xl border border-line px-3 py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px]">
        <span className="text-xs font-semibold text-ink-2">使っているキー</span>
        <code className="font-semibold text-ink">{hint.prefix}…</code>
        <span className="text-xs text-muted">（{hint.length}文字）</span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        {failed
          ? 'SalonOne の「API連携」の一覧で、使うキーの先頭と同じか確かめてください。違う時は、Vercel の SALONONE_API_KEY が本番（Production）で差し替わっていないか、差し替えた後に再デプロイしていません。同じ時は、そのキーが失効済みでないか、貼った値が途中で切れていないかを確かめてください。'
          : 'SalonOne の「API連携」の一覧の、このキーの先頭と同じキーで接続しています。'}
      </p>
      {hint.issues.map((t) => (
        <p key={t} className="mt-1.5 flex gap-1.5 text-xs font-medium leading-relaxed text-[#8f2121] dark:text-[#f2b0b0]">
          <Icon name="circle-alert" size={13} className="mt-0.5 shrink-0" />{t}
        </p>
      ))}
    </div>
  );
}

/** 接続テストの 1行（取得できた項目名 / エラーの説明） */
/** 継続管理の人数（SalonOne の マーケティング > 継続管理 の画面と見比べる用） */
function RetentionCounts({ counts }) {
  const line = (c) => `継続 ${c.continuing} / 要フォロー ${c.follow} / 要注意 ${c.attention} / 離反 ${c.churned}`;
  const members = counts.continuing + counts.follow + counts.attention;
  return (
    <div className="rounded-lg bg-surface-2 px-2.5 py-2 text-ink">
      <div>{line(counts)} → 会員数 {members}名（離反以外）</div>
      {counts.previousMonth ? <div className="text-muted">1か月前: {line(counts.previousMonth)}</div> : null}
      <div className="mt-1 text-muted">SalonOne の マーケティング &gt; 継続管理（サブスク）の人数と同じか確認してください。継続顧客数がすでに要フォロー・要注意を含む場合は会員数が多く出ます。</div>
    </div>
  );
}

/** 受付履歴・継続管理に出てきた値と、ダッシュボードでの扱い（集計の前提が実際のデータと合っているかの確認用） */
const VALUE_LABELS = [
  ['status', '状態'], ['cancelType', 'キャンセル区分'], ['classification', '区分'], ['firstVisit', '初回来店の印'], ['menu', 'メニュー'], ['planKind', 'プラン種別'], ['paymentMethod', '決済方法'],
  ['customerStatus', '顧客の状態'], ['planName', 'プラン名'],
];
function ReceptionValues({ values }) {
  const rows = VALUE_LABELS.filter(([k]) => values[k] && values[k].length);
  if (!rows.length) return null;
  return (
    <div className="rounded-lg bg-surface-2 px-2.5 py-2">
      <div className="mb-0.5 font-semibold text-ink">値の種類と、ダッシュボードでの扱い</div>
      {rows.map(([k, label]) => (
        <div key={k} className="text-ink-2"><span className="text-muted">{label}:</span> {values[k].map((v) => `${v.value} → ${v.as}`).join(' / ')}</div>
      ))}
    </div>
  );
}

function ProbeDetail({ r }) {
  if (!r.ok) return <span className="text-[#8f2121] dark:text-[#f2b0b0]">{(r.error || '').replace(/^SalonOne API エラー \([^)]*\): /, '')}</span>;
  const info = r.info ? Object.entries(r.info) : [];
  const nested = r.nested ? Object.entries(r.nested).filter(([, keys]) => keys.length) : [];
  return (
    <div className="space-y-1">
      {r.counts ? <RetentionCounts counts={r.counts} /> : null}
      {r.values ? <ReceptionValues values={r.values} /> : null}
      {info.length ? <div className="text-ink">{info.map(([k, v]) => `${k}: ${v}`).join(' / ')}</div> : null}
      <div>{r.sampleKeys && r.sampleKeys.length ? r.sampleKeys.join(', ') : '（0件のため項目名は確認できません）'}</div>
      {nested.map(([k, keys]) => <div key={k} className="text-muted"><code>{k}</code>: {keys.join(', ')}</div>)}
    </div>
  );
}

function ConnectionCard({ status, master, failed = false }) {
  const [probe, setProbe] = useState(null);
  const [busy, setBusy] = useState(false);
  const live = status && status.mode === 'live';
  const runProbe = async () => {
    setBusy(true);
    try {
      setProbe(await salonOne('probe'));
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const copyProbe = async () => {
    const res = await copyText(JSON.stringify({ at: new Date().toISOString(), baseUrl: probe.baseUrl, results: probe.results }, null, 2));
    showToast(res.ok ? '接続テストの結果をコピーしました' : 'コピーできませんでした', res.ok ? 'success' : 'error');
  };
  const clearCache = async () => {
    try {
      await salonOnePost('clearCache');
      refreshSalonOne();
      invalidate('salonone-master');
      showToast('SalonOne のデータを取り直します', 'success');
    } catch (e) {
      showToast(e.message, 'error');
    }
  };
  return (
    <Card title="SalonOne との接続" icon="plug"
      actions={status ? (!live ? <Badge tone="gold" icon="flask-conical">デモデータ</Badge>
        : failed ? <Badge tone="bad" icon="circle-x">接続できません</Badge>
          : <Badge tone="good" icon="circle-check">接続済み</Badge>) : null}>
      {!status ? <Skeleton className="h-24" /> : (
        <div className="space-y-4">
          {live && !failed ? (
            <p className="text-[13px] text-ink-2">
              <span className="font-semibold text-ink">{status.baseUrl}</span> の分析APIから、売上分析・受付履歴・継続管理・店舗・スタッフを読み取っています（読み取り専用）。
            </p>
          ) : null}
          {live ? <KeyHint hint={(probe && probe.key) || status.key} failed={failed || !!(probe && probe.results && probe.results.some((r) => r.ok === false))} /> : null}
          {live && failed ? (
            <div>
              <h3 className="mb-2 text-[13px] font-bold text-ink">キーを発行し直して差し替える手順</h3>
              <SetupSteps />
            </div>
          ) : null}
          {live ? null : (
            <>
              <Banner tone="demo" title="APIキーが未設定のため、デモデータで表示しています">
                実際の店舗・スタッフ名に、それらしい数字を当てはめています。次の手順で SalonOne とつなぐと実データに切り替わります。
              </Banner>
              <SetupSteps />
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button icon="activity" onClick={runProbe} loading={busy} disabled={!live}>接続テスト</Button>
            <Button variant="ghost" icon="refresh-cw" onClick={clearCache}>データを取り直す</Button>
          </div>
          {probe ? (
            probe.configured === false ? <p className="text-xs text-muted">{probe.message}</p> : (
              <div className="space-y-2">
                <div className="scroll-x rounded-xl border border-line">
                  <table className="data-table">
                    <thead><tr><th>データ</th><th>結果</th><th>項目名（先頭の1件）</th></tr></thead>
                    <tbody>
                      {probe.results.map((r) => (
                        <tr key={r.name}>
                          <td className="whitespace-nowrap">
                            <div className="font-semibold text-ink">{r.label || r.name}</div>
                            <code className="text-[11px] text-muted">{r.path || '—'}</code>
                          </td>
                          <td className="whitespace-nowrap">
                            {r.ok ? <Badge tone="good" icon="circle-check">{r.count}件{r.more ? '〜' : ''}</Badge> : <Badge tone="bad" icon="circle-x">{r.status || 'エラー'}</Badge>}
                          </td>
                          <td className="min-w-[16rem] text-xs text-ink-2"><ProbeDetail r={r} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Button variant="ghost" size="sm" icon="copy" onClick={copyProbe}>結果をコピー</Button>
                  <span className="text-xs text-muted">金額・顧客の情報は含まれません（継続管理の人数と、状態・決済方法などの値の種類だけ表示します）。うまくいかない時は開発担当に共有してください。</span>
                </div>
              </div>
            )
          ) : null}
          {probe && probe.results && probe.results.some((r) => r.ok === false) ? (
            <p className="text-xs leading-relaxed text-muted">
              エラーの説明に沿って SalonOne 側の設定（キー・機能・為替レート）を確認してください。<code>error_id</code> が出ている場合は、SalonOne の運営に伝えると原因を調べてもらえます。
            </p>
          ) : null}
          {master && master.mode === 'live' ? (
            <p className="text-xs text-muted">SalonOne 側: 店舗 {master.shops.length} / スタッフ {master.staff.length} / 来店経由 {master.sources.length}</p>
          ) : null}
        </div>
      )}
    </Card>
  );
}

function MappingSection({ title, icon, subtitle, rows, options, value, onChange, onAuto, onSave, saving, disabled, emptyText }) {
  return (
    <Card title={title} icon={icon} subtitle={subtitle}
      actions={onAuto ? <Button size="sm" variant="ghost" icon="wand-sparkles" onClick={onAuto} disabled={disabled}>名前で自動対応</Button> : null}>
      {rows.length === 0 ? <EmptyState compact icon="inbox" title={emptyText} /> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-ink">{r.label}</div>
                {r.sub ? <div className="text-[11px] text-muted">{r.sub}</div> : null}
              </div>
              <Select className="sm:w-72" value={value[r.id] || ''} onChange={(e) => onChange(r.id, e.target.value)} disabled={disabled} aria-label={`${r.label} の対応先`}>
                <option value="">{r.placeholder || '未連携'}</option>
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-end">
        <Button variant="primary" icon="save" onClick={onSave} loading={saving} disabled={disabled}>保存</Button>
      </div>
    </Card>
  );
}

/**
 * 店舗の合算: ダッシュボードの 1店舗に、別の SalonOne の店舗の数字を足す（同じ住所・同じスタッフの別ブランドの店舗。例: 大和店に titi 大和店）。
 * 売上・施術・新規・契約・会員数・退会率・目標・出納帳（同じレジ）・本日のお客様を合わせ、売上分析・ホームに内訳を出す
 */
function ShopMergeCard({ stores, shops, shopMap, value, onChange, onSave, saving, disabled }) {
  const nameOf = (id) => (shops.find((x) => String(x.id) === String(id)) || {}).name || String(id);
  const primaryIds = new Set(Object.values(shopMap).filter(Boolean).map(String));
  const rows = stores.filter((st) => shopMap[st.id]);
  const extrasOf = (sid) => [].concat(value[sid] || []).map(String);
  const takenElsewhere = (sid) => new Set(Object.entries(value).filter(([k]) => k !== sid).flatMap(([, ids]) => [].concat(ids || [])).map(String));
  return (
    <Card title="店舗の合算" icon="combine"
      subtitle="同じ住所・同じスタッフで営業している別ブランドの店舗を、1つの店舗として数えます（例: 大和店に titi 大和店）。売上・施術・新規・契約・会員数・退会率・目標・出納帳・本日のお客様を合わせ、売上分析とホームに内訳を出します">
      {rows.length === 0 ? <EmptyState compact icon="store" title="先に「店舗の対応付け」を保存してください" /> : (
        <ul className="divide-y divide-line">
          {rows.map((st) => {
            const extras = extrasOf(st.id);
            const taken = takenElsewhere(st.id);
            const options = shops.filter((x) => {
              const id = String(x.id);
              return id !== String(shopMap[st.id]) && !primaryIds.has(id) && !taken.has(id) && !extras.includes(id);
            });
            return (
              <li key={st.id} className="py-3">
                <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                  <span className="font-semibold text-ink">{st.name}</span>
                  <span className="text-muted">＝</span>
                  <Badge tone="neutral">{nameOf(shopMap[st.id])}</Badge>
                  {extras.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1">
                      <span className="text-muted">＋</span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-0.5 pl-2.5 pr-1 text-[11px] font-semibold text-brand-800 dark:bg-brand-500/15 dark:text-brand-200">
                        {nameOf(id)}
                        <button type="button" disabled={disabled} onClick={() => onChange(st.id, extras.filter((x) => x !== id))}
                          className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-brand-100 dark:hover:bg-brand-500/25" aria-label={`${nameOf(id)}の合算をやめる`}>
                          <Icon name="x" size={12} />
                        </button>
                      </span>
                    </span>
                  ))}
                </div>
                {options.length ? (
                  <Select className="mt-2 sm:w-72" value="" disabled={disabled} aria-label={`${st.name}に合算する SalonOne の店舗`}
                    onChange={(e) => { if (e.target.value) onChange(st.id, [...extras, e.target.value]); }}>
                    <option value="">＋ 合算する SalonOne の店舗を追加</option>
                    {options.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">合算した店舗のスタッフは、その店舗のスタッフとして一覧に出ます。インセンティブの売上の指標は「インセンティブ制度」で店舗ごとに変えられます。</p>
        <Button variant="primary" icon="save" onClick={onSave} loading={saving} disabled={disabled || rows.length === 0}>保存</Button>
      </div>
    </Card>
  );
}

/**
 * スタッフの合算: 同じ人が別ブランドの店舗で別のスタッフ名で施術している時（例: titi 大和店の「サロン」）、
 * その実績を本人の実績として数える（dash_config 'salonone.staffMerge' { 合算先: [合算するスタッフ] }）。
 * スタッフ別の数字・インセンティブ・推移に入り、合算したスタッフは一覧に出ない
 * @param {Array<{ target:string, aliases:string[] }>} candidates 同じ店舗に同じ名前で分かれて登録されているスタッフ
 */
function StaffMergeCard({ staff, shops, value, candidates = [], onChange, onSave, saving, disabled }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const label = (id) => {
    const s = staff.find((x) => String(x.id) === String(id));
    if (!s) return `ID: ${id}`;
    const shop = shops.find((x) => String(x.id) === String(s.shopId));
    return `${s.name}${shop ? `（${shop.name}）` : ''}`;
  };
  const pairs = Object.entries(value).flatMap(([target, ids]) => [].concat(ids || []).map((id) => [String(id), String(target)]));
  const aliases = new Set(pairs.map(([a]) => a));
  const targets = new Set(pairs.map(([, t]) => t));
  // 合算するスタッフ: まだ合算していない・合算先でもないスタッフ / 合算先: 合算したスタッフ以外
  const fromOptions = staff.filter((s) => !aliases.has(String(s.id)) && !targets.has(String(s.id)));
  const toOptions = staff.filter((s) => String(s.id) !== from && !aliases.has(String(s.id)));
  const add = () => {
    if (!from || !to || from === to) return;
    onChange({ ...value, [to]: [...[].concat(value[to] || []).map(String), from] });
    setFrom('');
    setTo('');
  };
  const suggested = candidates.flatMap((c) => c.aliases.filter((id) => !aliases.has(id) && !targets.has(id) && !aliases.has(c.target)).map((id) => [id, c.target]));
  const remove = (alias, target) => {
    const rest = [].concat(value[target] || []).map(String).filter((x) => x !== alias);
    const next = { ...value };
    if (rest.length) next[target] = rest;
    else delete next[target];
    onChange(next);
  };
  return (
    <Card title="スタッフの合算" icon="users-round"
      subtitle="同じ人が別ブランドの店舗で別のスタッフ名で施術している時（例: titi 大和店の「サロン」）、その実績を本人の実績として数えます。スタッフ別の数字・インセンティブ・推移に入り、合算したスタッフは一覧に出ません">
      {suggested.map(([alias, target]) => (
        <Banner key={alias} tone="warn" className="mb-3" title="同じ名前のスタッフが分かれて登録されています"
          action={<Button size="sm" variant="secondary" icon="plus" disabled={disabled} onClick={() => onChange({ ...value, [target]: [...[].concat(value[target] || []).map(String), alias] })}>合算に追加</Button>}>
          {label(alias)} と {label(target)}。同じ人なら合算してください（今は実績もインセンティブの判定も分かれています）
        </Banner>
      ))}
      {pairs.length ? (
        <ul className="divide-y divide-line">
          {pairs.map(([alias, target]) => (
            <li key={alias} className="flex items-center justify-between gap-2 py-2.5">
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px]">
                <span className="font-semibold text-ink">{label(alias)}</span>
                <Icon name="arrow-right" size={14} className="text-muted" />
                <span className="font-semibold text-ink">{label(target)}</span>
              </span>
              <button type="button" disabled={disabled} onClick={() => remove(alias, target)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface-3 disabled:opacity-40" aria-label={`${label(alias)}の合算をやめる`}>
                <Icon name="x" size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-[13px] text-muted">合算しているスタッフはいません</p>}
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-center">
        <Select value={from} disabled={disabled} onChange={(e) => setFrom(e.target.value)} aria-label="合算するスタッフ">
          <option value="">合算するスタッフ（例: サロン）</option>
          {fromOptions.map((s) => <option key={s.id} value={s.id}>{label(s.id)}</option>)}
        </Select>
        <Icon name="arrow-right" size={16} className="mx-auto hidden text-muted sm:block" />
        <Select value={to} disabled={disabled} onChange={(e) => setTo(e.target.value)} aria-label="合算先のスタッフ">
          <option value="">合算先のスタッフ（本人）</option>
          {toOptions.map((s) => <option key={s.id} value={s.id}>{label(s.id)}</option>)}
        </Select>
        <Button icon="plus" onClick={add} disabled={disabled || !from || !to}>追加</Button>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">「追加」のあと「保存」で反映します。本日のお客様の担当も合算先の名前で出ます。</p>
        <Button variant="primary" icon="save" onClick={onSave} loading={saving} disabled={disabled}>保存</Button>
      </div>
    </Card>
  );
}

/** 自動で決まった 1回分の金額の説明 */
function autoLabel(p) {
  if (p.learned) return `${yen(p.learned)}（SalonOne の消化額・${p.samples}件）`;
  if (p.priceUnit) return `${yen(p.priceUnit)}（${yen(p.price)} ÷ ${p.sessions}回）`;
  return '自動では決まりません';
}

/**
 * プランの施術 1回分の金額（施術消化売上で、SalonOne の消化額が 0円のサブスクの来店に当てる金額）。
 * 自動で決まった金額と決め方を出し、決まらない・違うプランだけ金額を入れる（dash_config 'salonone.planUnits'）
 */
function PlanUnitsCard({ demo }) {
  const thisMonth = monthOf(todayJst());
  const [month, setMonth] = useState(thisMonth);
  const res = useResource(demo ? null : `salonone-plan-units:${month}`, () => salonOne('planUnits', { month }), { maxAge: 5 * 60 * 1000 });
  const data = res.shown;
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setDraft(Object.fromEntries(data.plans.filter((p) => p.setting).map((p) => [p.name, String(p.setting)])));
  }, [data]);

  const save = async () => {
    setSaving(true);
    try {
      const clean = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Math.round(Number(String(v).replace(/[,，円\s]/g, '')))]).filter(([, v]) => v > 0));
      await saveDashConfig('salonone.planUnits', clean);
      refreshSalonOne();
      invalidate('salonone-plan-units:');
      showToast('プランの 1回分の金額を保存しました', 'success');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="プランの 1回分の金額" icon="calculator"
      subtitle="施術消化売上は施術 1回分の金額の合計です。SalonOne の消化額が 0円のサブスクの来店には、そのお客様のプランのこの金額を当てます。自動で決まらない・違うプランだけ入れてください">
      {demo ? null : (
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="text-xs text-muted">来店の数を見る月</span>
          <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="来店の数を見る月" className="h-9 w-auto py-1 text-[13px]">
            {[0, 1, 2].map((i) => addMonths(thisMonth, -i)).map((m) => <option key={m} value={m}>{formatMonthJa(m)}</option>)}
          </Select>
        </div>
      )}
      {demo ? (
        <p className="text-[13px] text-muted">APIキーを登録すると、SalonOne のプランが並びます。</p>
      ) : res.error && !data ? (
        <Banner tone="bad" title="プランの情報を取得できませんでした">{res.error.message}</Banner>
      ) : !data ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : data.plans.length === 0 ? (
        <EmptyState compact icon="tags" title="プランがまだありません" message="サブスク・回数券のお客様が来店すると、ここに並びます" />
      ) : (
        <>
          {data.unknownVisits > 0 ? (
            <Banner tone="warn" className="mb-3" title={`${formatMonthJa(month)}に 1回分の金額がわからない来店が ${data.unknownVisits}件あります`}>
              施術消化売上に入っていません。「わからない来店」のあるプランに金額を入れて保存してください。
            </Banner>
          ) : null}
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {data.plans.map((p) => (
              <li key={p.name} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-bold text-ink">{p.name}</span>
                    {p.unknownVisits > 0 ? <Badge tone="bad" icon="circle-alert">わからない来店 {p.unknownVisits}件</Badge> : null}
                    {p.visits > 0 ? <Badge tone="info">0円の来店に当てた {p.visits}件</Badge> : null}
                  </div>
                  <div className="mt-0.5 text-xs text-muted">自動: {autoLabel(p)}</div>
                </div>
                <label className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-ink-2 sm:hidden">設定</span>
                  <Input inputMode="numeric" value={draft[p.name] || ''} placeholder={p.learned || p.priceUnit ? String(p.learned || p.priceUnit) : '金額'}
                    onChange={(e) => setDraft((d) => ({ ...d, [p.name]: e.target.value }))} aria-label={`${p.name} の 1回分の金額`} className="h-10 w-full py-1 text-right sm:w-32" />
                  <span className="text-sm text-ink-2">円</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">空欄のプランは自動の金額を使います。物販は来店ごとに分けられないため、月の合計から SalonOne の物販売上を差し引きます。</p>
            <Button variant="primary" icon="save" loading={saving} onClick={save}>保存</Button>
          </div>
        </>
      )}
    </Card>
  );
}

export default function SalonOneSettings() {
  const status = useResource('salonone-status', () => salonOne('status'), { maxAge: 60 * 1000 });
  const masterRes = useResource('salonone-master', () => salonOne('master'), { maxAge: 5 * 60 * 1000 });
  const storesRes = useStores();
  const staffRes = useStaffList();
  const master = masterRes.shown;
  const demo = master && master.mode === 'demo';

  const [shopMap, setShopMap] = useState({});
  const [staffMap, setStaffMap] = useState({});
  const [channelMap, setChannelMap] = useState({});
  const [mergeMap, setMergeMap] = useState({});
  const [staffMerge, setStaffMerge] = useState({});
  const [planRules, setPlanRules] = useState({ sharePlanKeyword: '', payPerVisitKeyword: '' });
  const [saving, setSaving] = useState('');

  useEffect(() => {
    if (!master) return;
    setShopMap(master.mapping.shopMap || {});
    setStaffMap(master.mapping.staffMap || {});
    setChannelMap(master.mapping.channelMap || {});
    setMergeMap(master.mapping.shopMerge || {});
    setStaffMerge(master.mapping.staffMerge || {});
    setPlanRules({ sharePlanKeyword: '', payPerVisitKeyword: '', ...(master.mapping.planRules || {}) });
  }, [master]);

  const stores = storesRes.shown || [];
  const staff = useMemo(() => (staffRes.shown || []).filter((s) => s.status !== 'inactive'), [staffRes.shown]);

  const save = async (key, value, label) => {
    setSaving(key);
    try {
      // 未選択（空文字）は保存しない
      const clean = Object.fromEntries(Object.entries(value).filter(([, v]) => v));
      await saveDashConfig(key, clean);
      refreshSalonOne();
      invalidate('salonone-master');
      showToast(`${label}を保存しました`, 'success');
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setSaving('');
    }
  };

  const autoMatch = (list, targets, current, setter) => {
    const next = { ...current };
    let matched = 0;
    for (const item of list) {
      if (next[item.id]) continue;
      const hit = targets.find((t) => normName(t.name) === normName(item.name));
      if (hit) { next[item.id] = hit.id; matched += 1; }
    }
    setter(next);
    showToast(matched ? `${matched}件を名前で対応付けました（保存してください）` : '名前が一致する候補はありませんでした', matched ? 'success' : 'info');
  };

  if (masterRes.error && !master) {
    return (
      <div className="space-y-4">
        <Banner tone="bad" title="SalonOne の情報を取得できませんでした">{masterRes.error.message}</Banner>
        <ConnectionCard status={status.shown} master={null} failed />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ConnectionCard status={status.shown} master={master} />
      {!master ? <Skeleton className="h-64 rounded-2xl" /> : (
        <>
          {demo ? (
            <Banner tone="info">デモ中は、ダッシュボードの店舗・スタッフをそのまま SalonOne の店舗・スタッフとして扱います。店舗とスタッフの対応付けは APIキー登録後に設定してください（来店経由の対応付けはデモでも反映されます）。</Banner>
          ) : null}
          <MappingSection
            title="店舗の対応付け" icon="store" subtitle="ダッシュボードの店舗 → SalonOne の店舗"
            rows={stores.map((s) => ({ id: String(s.id), label: s.name, sub: `ID: ${s.id}` }))}
            options={master.shops.map((s) => ({ value: s.id, label: s.name }))}
            value={shopMap} onChange={(id, v) => setShopMap((m) => ({ ...m, [id]: v }))}
            onAuto={() => autoMatch(stores.map((s) => ({ id: String(s.id), name: s.name })), master.shops, shopMap, setShopMap)}
            onSave={() => save('salonone.shopMap', shopMap, '店舗の対応付け')} saving={saving === 'salonone.shopMap'}
            disabled={demo} emptyText="店舗が登録されていません（店舗タブで追加）"
          />
          <ShopMergeCard
            stores={stores.map((s) => ({ id: String(s.id), name: s.name }))} shops={master.shops} shopMap={master.mapping.shopMap || {}}
            value={mergeMap} onChange={(id, ids) => setMergeMap((m) => ({ ...m, [id]: ids }))}
            onSave={() => save('salonone.shopMerge', Object.fromEntries(Object.entries(mergeMap).filter(([, ids]) => ids && ids.length)), '店舗の合算')}
            saving={saving === 'salonone.shopMerge'} disabled={demo}
          />
          <MappingSection
            title="スタッフの対応付け" icon="users" subtitle="スタッフURLでログインした人が、SalonOne のどのスタッフの実績を見るか"
            rows={staff.map((s) => ({ id: String(s.id), label: s.name, sub: roleLabel(s.role), placeholder: isOwnerRole(s.role) ? '対応なし（施術しない場合）' : '未連携' }))}
            options={master.staff.map((s) => ({ value: s.id, label: `${s.name}${s.shopId ? `（${(master.shops.find((x) => x.id === s.shopId) || {}).name || s.shopId}）` : ''}` }))}
            value={staffMap} onChange={(id, v) => setStaffMap((m) => ({ ...m, [id]: v }))}
            onAuto={() => autoMatch(staff.map((s) => ({ id: String(s.id), name: s.name })), master.staff, staffMap, setStaffMap)}
            onSave={() => save('salonone.staffMap', staffMap, 'スタッフの対応付け')} saving={saving === 'salonone.staffMap'}
            disabled={demo} emptyText="スタッフが登録されていません（スタッフタブで追加）"
          />
          <StaffMergeCard
            staff={master.staff} shops={master.shops} value={staffMerge} onChange={setStaffMerge}
            candidates={(master.resolved && master.resolved.splitStaff) || []}
            onSave={() => save('salonone.staffMerge', Object.fromEntries(Object.entries(staffMerge).filter(([, ids]) => ids && ids.length)), 'スタッフの合算')}
            saving={saving === 'salonone.staffMerge'} disabled={demo}
          />
          <MappingSection
            title="来店経由 → 集客経路" icon="route"
            subtitle="インセンティブの「3経路（ホットペッパー・Meta広告・ホームページ）」「Minimo・Threads・Instagram」「紹介」の判定に使います。未設定は名前から自動判定します"
            rows={master.sources.map((name) => ({ id: name, label: name, placeholder: `自動: ${channelLabel(guessChannel(name))}` }))}
            options={CHANNELS.map((c) => ({ value: c.key, label: c.label }))}
            value={channelMap} onChange={(id, v) => setChannelMap((m) => ({ ...m, [id]: v }))}
            onSave={() => save('salonone.channelMap', channelMap, '来店経由の対応付け')} saving={saving === 'salonone.channelMap'}
            emptyText="直近の来店経由データがありません"
          />
          <Card title="プランの判定" icon="tags" subtitle="プラン名に含まれる言葉で判定します（カンマ区切りで複数可）">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="シェアプラン" hint="紹介インセンティブの対象外にします（既定: シェア）">
                <Input value={planRules.sharePlanKeyword || ''} placeholder="シェア" onChange={(e) => setPlanRules((r) => ({ ...r, sharePlanKeyword: e.target.value }))} />
              </Field>
              <Field label="都度払い" hint="この言葉を含むプランは新規契約に数えず、このプランのサブスクだけのお客様は会員数・平均継続期間に数えません（既定: 都度）">
                <Input value={planRules.payPerVisitKeyword || ''} placeholder="都度" onChange={(e) => setPlanRules((r) => ({ ...r, payPerVisitKeyword: e.target.value }))} />
              </Field>
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="primary" icon="save" loading={saving === 'salonone.planRules'}
                onClick={() => save('salonone.planRules', planRules, 'プランの判定')}>保存</Button>
            </div>
          </Card>
          <PlanUnitsCard demo={demo} />
          <p className={cx('flex items-start gap-1.5 text-xs leading-relaxed text-muted')}>
            <Icon name="shield-check" size={14} className="mt-px" />
            APIキーはサーバーの環境変数にのみ保存され、ブラウザやスタッフの端末には送られません。SalonOne のデータは読み取りのみで、書き換えることはありません。
          </p>
        </>
      )}
    </div>
  );
}
