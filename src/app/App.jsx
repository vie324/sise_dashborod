import { Suspense, lazy, useEffect, useState } from 'react';
import Shell from './Shell.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { useRoute, basePath } from './router.js';
import { AppProvider, useApp } from './state.jsx';
import { NAV } from './nav.js';
import { clearDevice } from './logout.js';
import { Toaster, ConfirmHost } from '../ui/feedback.jsx';
import { Button, Input, Banner, Skeleton } from '../ui/primitives.jsx';
import Icon from '../ui/Icon.jsx';
import { currentAccess, applyServerAccess } from '../lib/access.js';
import { dbGet, dbPost, onAuthError } from '../lib/api.js';
import { keepOnDevice, resumeFromDevice } from '../lib/hooks.js';

import HomePage from '../features/home/HomePage.jsx';
import IncentivesPage from '../features/incentives/IncentivesPage.jsx';
import GoalsPage from '../features/goals/GoalsPage.jsx';
import SalesPage from '../features/sales/SalesPage.jsx';
import LeadsPage from '../features/leads/LeadsPage.jsx';

// 出納帳・施術ツール・設定は開いた時に読み込む（最初の表示を軽くする）
const loadCashbook = () => import('../features/cashbook/CashbookPage.jsx');
const loadMandala = () => import('../features/mandala/MandalaPage.jsx');
const CashbookPage = lazy(loadCashbook);
const CarePage = lazy(() => import('../features/care/CarePage.jsx'));
const SettingsPage = lazy(() => import('../features/settings/SettingsPage.jsx'));
const MandalaPage = lazy(loadMandala);

/** 毎日開く画面は、手の空いた時に先に読んでおく（開いた時に待たせない。通信量を抑える設定の端末では読まない） */
function usePrefetchPages() {
  useEffect(() => {
    const save = navigator.connection && navigator.connection.saveData;
    if (save) return undefined;
    const timer = setTimeout(() => {
      for (const load of [loadCashbook, loadMandala]) load().catch(() => { /* 開いた時に読み直す */ });
    }, 5000);
    return () => clearTimeout(timer);
  }, []);
}

function PageLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="読み込み中">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-[160px] rounded-2xl" />
      <Skeleton className="h-[260px] rounded-2xl" />
    </div>
  );
}

const PAGES = {
  '/': HomePage,
  '/incentives': IncentivesPage,
  '/goals': GoalsPage,
  '/sales': SalesPage,
  '/leads': LeadsPage,
  '/cashbook': CashbookPage,
  '/settings': SettingsPage,
  '/mandala': MandalaPage,
};

// ------------------------------------------------------------
// ログイン系の画面
// ------------------------------------------------------------
function GateLayout({ icon, title, subtitle, children }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-5">
      <div className="card w-full max-w-sm p-7">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white"><Icon name={icon} size={24} /></div>
          <h1 className="text-lg font-bold text-ink">{title}</h1>
          {subtitle ? <p className="mt-1 text-[13px] text-muted">{subtitle}</p> : null}
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * パスワードの入力。rememberLabel があれば「この端末ではしばらくパスワードを聞かない」のチェックを出す（最初はチェックあり）
 * onSubmit(password, remember) → エラーの文（成功なら null）
 */
function PasswordForm({ submitLabel, onSubmit, rememberLabel = '', rememberHint = '' }) {
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError('');
    const err = await onSubmit(password, !!rememberLabel && remember);
    setBusy(false);
    if (err) { setError(err); setPassword(''); }
  };
  return (
    <form onSubmit={submit}>
      <label className="field-label" htmlFor="gate-pw">パスワード</label>
      <Input id="gate-pw" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={error ? 'true' : undefined} />
      {error ? <p className="mt-2 flex items-center gap-1 text-xs font-medium text-[#b42323] dark:text-[#f08a8a]"><Icon name="circle-alert" size={13} />{error}</p> : null}
      {rememberLabel ? (
        <div className="mt-3 flex min-h-[44px] items-start gap-2.5">
          <input id="gate-remember" type="checkbox" className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[var(--chart-sales)]" checked={remember}
            onChange={(e) => setRemember(e.target.checked)} aria-describedby={rememberHint ? 'gate-remember-hint' : undefined} />
          <div className="min-w-0">
            <label htmlFor="gate-remember" className="cursor-pointer text-[13px] font-semibold text-ink">{rememberLabel}</label>
            {rememberHint ? <p id="gate-remember-hint" className="mt-0.5 text-xs text-muted">{rememberHint}</p> : null}
          </div>
        </div>
      ) : null}
      <Button type="submit" variant="primary" className="mt-4 w-full" loading={busy} disabled={!password}>{submitLabel}</Button>
    </form>
  );
}

function AdminLogin({ onSuccess }) {
  return (
    <GateLayout icon="shield-check" title="管理者ログイン" subtitle="si'se ダッシュボード">
      <PasswordForm submitLabel="ログイン"
        rememberLabel="この端末ではログインしたままにする"
        rememberHint="30日間パスワードを聞きません（使うたびに延びます）。共用の端末ではチェックを外してください"
        onSubmit={async (password, remember) => {
          const r = await dbPost('auth', { action: 'login', password, remember });
          if (r && r.success) { onSuccess(remember); return null; }
          return (r && r.error) || 'ログインに失敗しました';
        }} />
    </GateLayout>
  );
}

// スタッフURLのパスワード: 開いたことをこの端末に覚えておく
//   「しばらく聞かない」: localStorage に 30日（開くたびに延びる）/ 外した時: このタブの間だけ（sessionStorage）
const STAFF_UNLOCK_KEY = 'sise_pw_verified';
const STAFF_UNLOCK_DAYS = 30;

function rememberStaffUnlock(staffId, remember) {
  try {
    if (remember) localStorage.setItem(STAFF_UNLOCK_KEY, JSON.stringify({ staffId, until: Date.now() + STAFF_UNLOCK_DAYS * 86400000 }));
    else localStorage.removeItem(STAFF_UNLOCK_KEY);
    sessionStorage.setItem(STAFF_UNLOCK_KEY, staffId);
  } catch (_) { /* noop */ }
}

function isStaffUnlocked(staffId) {
  try {
    if (sessionStorage.getItem(STAFF_UNLOCK_KEY) === staffId) return true;
    const saved = JSON.parse(localStorage.getItem(STAFF_UNLOCK_KEY) || 'null');
    if (saved && saved.staffId === staffId && Number(saved.until) > Date.now()) {
      rememberStaffUnlock(staffId, true); // 開くたびに延ばす
      return true;
    }
  } catch (_) { /* noop */ }
  return false;
}

/** 「しばらく聞かない」を選んだ端末か（端末に数字を残してよいか） */
function isStaffRemembered(staffId) {
  if (!currentAccess.hasPassword) return true;
  try {
    const saved = JSON.parse(localStorage.getItem(STAFF_UNLOCK_KEY) || 'null');
    return !!saved && saved.staffId === staffId && Number(saved.until) > Date.now();
  } catch (_) {
    return false;
  }
}

function StaffPasswordLock({ onUnlock }) {
  return (
    <GateLayout icon="lock" title="パスワード入力" subtitle={`${currentAccess.name} さんのページです`}>
      <PasswordForm submitLabel="開く"
        rememberLabel="この端末ではしばらくパスワードを聞かない"
        rememberHint="30日間パスワードを聞きません（開くたびに延びます）。共用の端末ではチェックを外してください"
        onSubmit={async (password, remember) => {
          const r = await dbPost('auth', { action: 'verifyPassword', password });
          if (r && r.success) {
            rememberStaffUnlock(currentAccess.staffId, remember);
            onUnlock();
            return null;
          }
          return (r && r.error) || 'パスワードが正しくありません';
        }} />
    </GateLayout>
  );
}

// サーバーが返す理由（api/_lib/auth.js）→ 画面の説明
const INVALID_REASONS = {
  staff_id_missing: '以前のダッシュボードで発行されたURLです。今のダッシュボードでは使えません。',
  legacy_token_disabled: '以前の形式のURLです。今は使えなくなっています。',
  token_invalid: 'URLが正しくありません。途中で切れていないか確認してください。',
  signed_bad_signature: 'URLが正しくありません。途中で切れていないか確認してください。',
  signed_malformed: 'URLが正しくありません。途中で切れていないか確認してください。',
  signed_invalid_payload: 'URLが正しくありません。',
  staff_id_mismatch: 'URLが正しくありません。',
  signed_expired: 'URLの有効期限（発行から1年）が切れています。',
  staff_not_found: 'このURLのスタッフが登録されていません（削除された可能性があります）。',
  staff_inactive: 'このスタッフは無効になっています。',
};

function InvalidAccess({ reason }) {
  if (reason === 'db_error') {
    return (
      <GateLayout icon="wifi-off" title="開けませんでした" subtitle="サーバーに接続できませんでした">
        <Banner tone="warn">時間をおいて、もう一度開いてください。</Banner>
      </GateLayout>
    );
  }
  return (
    <GateLayout icon="link-2-off" title="このURLは使えません" subtitle={INVALID_REASONS[reason] || 'スタッフURLが無効か、期限切れです'}>
      <Banner tone="warn">
        オーナー（管理者）に新しいURLの発行を依頼してください。
        <span className="mt-1 block text-xs opacity-80">発行は 設定 → スタッフ →「URLをコピー」でできます。</span>
        {reason ? <span className="mt-1 block text-[11px] opacity-60">理由: {reason}</span> : null}
      </Banner>
    </GateLayout>
  );
}

function NoAccess() {
  return (
    <div className="card card-pad">
      <p className="text-sm text-ink-2">このページを表示する権限がありません。</p>
    </div>
  );
}

/**
 * 施術ツールは、ほかの画面を見て戻っても中身（撮った写真・書きかけのレポート）を残す。
 * 裏にある間はカメラと自動の読み直しを止める。日付が変わったら捨てる（日付の欄と前の日のお客様を残さないため）
 */
function KeptCare({ active, path }) {
  const { today } = useApp();
  const [day, setDay] = useState('');
  useEffect(() => { if (active) setDay(today); }, [active, today]);
  if (!active && day !== today) return null;
  return (
    <div hidden={!active} className={active ? 'animate-page-in' : undefined}>
      <ErrorBoundary resetKey={active ? path : ''}>
        <Suspense fallback={<PageLoading />}><CarePage active={active} /></Suspense>
      </ErrorBoundary>
    </div>
  );
}

// ------------------------------------------------------------
// アプリ本体
// ------------------------------------------------------------
function Main({ adminSession }) {
  const path = useRoute();
  const base = basePath(path);
  const care = base === '/care';
  const Page = PAGES[base] || HomePage;
  const navItem = NAV.find((n) => n.path === base) || NAV[0];
  const allowed = !navItem.show || navItem.show();
  usePrefetchPages();

  useEffect(() => {
    document.title = `${navItem.label} | si'se ダッシュボード`;
  }, [navItem.label]);

  return (
    <Shell path={path} title={navItem.label} adminSession={adminSession}>
      <KeptCare active={care && allowed} path={path} />
      {/* 画面を切り替えた時だけ、ふわっと出す（画面の中の階層の移動は各画面に任せる） */}
      {care && allowed ? null : (
        <div key={base} className="animate-page-in">
          <ErrorBoundary resetKey={path}>
            <Suspense fallback={<PageLoading />}>
              {allowed ? <Page path={path} /> : <NoAccess />}
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------
// 起動
// ------------------------------------------------------------
// この端末に同じ人の前回の数字が残っていれば、サーバーの応答を待たずに先に見せ、裏で権限と数字を確かめる。
// 「ログインしたままにする」「しばらく聞かない」を外した共用の端末には残していないので、応答を待ってから見せる
const ownerId = currentAccess ? `staff:${currentAccess.staffId}` : 'admin';
const accessOf = (a) => (a ? { role: a.role, name: a.name, storeIds: [...a.storeIds].sort() } : null);
const resumed = (() => {
  if (currentAccess && (currentAccess.invalid || !isStaffUnlocked(currentAccess.staffId) && currentAccess.hasPassword)) return false;
  const saved = resumeFromDevice(ownerId);
  if (!saved) return false;
  applyServerAccess(saved.access);
  return true;
})();

export default function App() {
  const [auth, setAuth] = useState(() => ({ loading: !currentAccess && !resumed, requiresAuth: false, authenticated: resumed && !currentAccess, remember: false }));
  const [unlocked, setUnlocked] = useState(() => !currentAccess || !currentAccess.hasPassword || isStaffUnlocked(currentAccess.staffId));
  const [invalidReason, setInvalidReason] = useState(currentAccess && currentAccess.invalid ? 'token_invalid' : '');
  // スタッフURL: サーバーに今の権限を聞いてから表示する（無効な URL はここで 401 になり案内を出す）
  const [checkingStaff, setCheckingStaff] = useState(() => !!currentAccess && !currentAccess.invalid && !resumed);
  // サーバーで権限を確かめられたか（確かめてから、数字を端末に残し始める）
  const [verified, setVerified] = useState(false);
  // 前回と権限（ロール・店舗）が変わっていた時に、画面を作り直すための番号
  const [accessVersion, setAccessVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (currentAccess && currentAccess.invalid) return undefined;
    dbGet('auth').then((r) => {
      if (cancelled) return;
      if (currentAccess) {
        if (r && r.staff) {
          const before = JSON.stringify(accessOf(currentAccess));
          applyServerAccess(r.staff);
          if (resumed && JSON.stringify(accessOf(currentAccess)) !== before) {
            clearDevice();
            setAccessVersion((v) => v + 1);
          }
          setVerified(true);
        }
        setCheckingStaff(false);
        return;
      }
      // 通信できない時は、残っている前回の数字を見せたままにする
      if (resumed && (!r || r.error)) return;
      const ok = !!(r && !r.error && (!r.requiresAuth || r.authenticated));
      setAuth({ loading: false, requiresAuth: !!(r && r.requiresAuth), authenticated: !!(r && r.authenticated), remember: !!(r && (r.remember || !r.requiresAuth)) });
      setVerified(ok);
    });
    return () => { cancelled = true; };
  }, []);

  // API が 401 を返したら（セッション切れ・URL失効）ログイン画面へ
  useEffect(() => onAuthError((body) => {
    if (body && body.requiresAdminLogin) setAuth((a) => ({ ...a, loading: false, requiresAuth: true, authenticated: false }));
    else if (currentAccess && body && typeof body.error === 'string' && body.error.startsWith('認証エラー')) setInvalidReason(body.error.replace('認証エラー: ', ''));
  }), []);

  const needsLogin = !currentAccess && !auth.loading && auth.requiresAuth && !auth.authenticated;
  const canShow = !invalidReason && !needsLogin && !checkingStaff && !auth.loading && unlocked;

  // 権限を確かめられたら、読んだ数字を端末に残し始める。ログインが要る・URLが使えない時は残したものを消す
  useEffect(() => {
    if (invalidReason || needsLogin) clearDevice();
    else if (canShow && verified) keepOnDevice({ owner: ownerId, access: accessOf(currentAccess), persistent: currentAccess ? isStaffRemembered(currentAccess.staffId) : auth.remember });
  }, [invalidReason, needsLogin, canShow, verified, auth.remember, accessVersion]);

  let content;
  if (invalidReason) content = <InvalidAccess reason={invalidReason} />;
  else if (checkingStaff || auth.loading) content = <div className="flex min-h-screen items-center justify-center text-sm text-muted">読み込み中…</div>;
  else if (!unlocked) content = <StaffPasswordLock onUnlock={() => setUnlocked(true)} />;
  else if (needsLogin) content = <AdminLogin onSuccess={(remember) => { setAuth((a) => ({ ...a, authenticated: true, remember })); setVerified(true); }} />;
  else content = (
    <AppProvider key={accessVersion}>
      <Main adminSession={auth} />
    </AppProvider>
  );

  return (
    <ErrorBoundary>
      {content}
      <Toaster />
      <ConfirmHost />
    </ErrorBoundary>
  );
}
