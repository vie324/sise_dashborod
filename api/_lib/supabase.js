import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// ローカル開発サーバー（scripts/dev-server.mjs --mock-db）はメモリ上の疑似 DB を
// globalThis に差し込む。本番では存在しないので常に実際の Supabase を使う。
const devMock = globalThis.__SISE_SUPABASE_MOCK__ || null;

export const supabaseConfigured = !!devMock || !!(supabaseUrl && supabaseServiceKey);

if (!supabaseConfigured) {
  console.warn('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set');
}

// service_role key を使用 (Vercel API Routes からのみアクセス)
// フロントエンドには公開しない
// 未設定時（ローカル開発・テスト）は import 時に例外で落ちないよう仮の URL で
// クライアントを作る。クエリは接続エラーとして返り、呼び出し側で扱われる。
export const supabase = devMock || createClient(supabaseUrl || 'http://127.0.0.1:54321', supabaseServiceKey || 'unconfigured', {
  auth: { persistSession: false }
});

/**
 * 条件に合う行を最後まで読む。Supabase は 1回の取得で返す行数に上限があり（既定 1000行）、
 * 超えた分は何も言わずに落ちるため、増え続ける表（出納帳・日次締め など）はこれで読む。
 * @param {() => object} build 並び順まで決めた問い合わせを作る（ページごとに作り直す。順番が変わらないよう一意の列まで並べる）
 */
export async function selectAll(build, { page = 1000 } = {}) {
  const rows = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build().range(from, from + page - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < page) return { data: rows, error: null };
  }
}
