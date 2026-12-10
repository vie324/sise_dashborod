import { Card, cx } from '../../../ui/primitives.jsx';
import { SKETCH_PAGES, pageTitle } from './pages.js';
import { viewById } from './views.js';

// ============================================================
// カウンセリング: 骨格図に書いて説明（ページを選ぶと全画面の SketchBoard を開く）
// 全身・頭ごとに「まとめて」（図を並べたページ）と図 1つずつのページ。書き込みのあるページには線の数を出す。
// 書き込みは同じお客様の間だけ残る（Counseling.jsx）
// ============================================================

export default function SketchLauncher({ sketches, onOpen }) {
  const total = SKETCH_PAGES.reduce((s, p) => s + ((sketches[p.id] || []).length ? 1 : 0), 0);
  return (
    <Card title="骨格図に書いて説明" icon="pencil-line"
      subtitle="カルテの骨格図に、指やペンで書き込みながらお客様の状態をご説明できます。図を選ぶと大きな画面で開きます（「まとめて」は全身の 3つ・頭の 2つを並べて書けます）">
      <div className="grid grid-cols-5 gap-1.5 sm:gap-2.5">
        {SKETCH_PAGES.map((p) => {
          const n = (sketches[p.id] || []).length;
          const views = p.views.map(viewById);
          return (
            <button key={p.id} type="button" onClick={() => onOpen(p.id)} aria-label={`${pageTitle(p)}に書き込む`}
              className={cx('group relative flex min-w-0 flex-col items-center gap-1 rounded-xl border border-line bg-surface p-1 pb-1.5 transition-colors hover:border-brand-300 hover:bg-brand-50/50 dark:hover:bg-brand-500/10 sm:p-1.5',
                views.length > 1 && 'col-span-2')}>
              <span className="flex h-24 w-full items-center justify-center gap-[5%] rounded-lg bg-white p-1 sm:h-36">
                {views.map((v) => (
                  <img key={v.id} src={v.src} alt="" loading="lazy" draggable={false} className="max-h-full min-w-0 max-w-full object-contain" />
                ))}
              </span>
              <span className="text-center text-[11px] font-semibold leading-tight text-ink-2 sm:text-xs">
                <span className="block text-muted sm:inline sm:after:content-['_']">{p.group}</span>{p.label}
              </span>
              {n ? (
                <span className="absolute right-1 top-1 rounded-full bg-[#e0312b] px-1.5 text-[10px] font-bold leading-[18px] text-white" title={`書き込み ${n}本`}>{n}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {total ? <p className="mt-2 text-xs text-muted">書き込みはこのお客様の間だけ残ります（別のお客様を選ぶと消えます）。残したい時は図を開いて「画像で保存」してください</p> : null}
    </Card>
  );
}
